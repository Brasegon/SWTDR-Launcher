#!/usr/bin/env node
/**
 * Administration de la distribution du launcher.
 *
 * - Envoi d'un zip de ressources (mods, config…) depuis le navigateur ;
 * - extraction dans un dossier temporaire, génération du manifest, puis bascule
 *   d'un seul coup sur la nouvelle version (l'ancienne est sauvegardée) ;
 * - journal en temps réel (Server-Sent Events).
 *
 * Le serveur n'écoute qu'en local : il est publié derrière Apache, qui gère la
 * connexion (AuthType Basic + .htpasswd). Voir le README du dépôt.
 */
import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import yauzl from 'yauzl'

const here = dirname(fileURLToPath(import.meta.url))
const MB = 1024 * 1024

const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3100),
  distribution: resolve(process.env.DISTRIBUTION_DIR || join(here, '..', 'distribution')),
  manifestScript: resolve(process.env.MANIFEST_SCRIPT || join(here, '..', 'tools', 'generate-manifest.mjs')),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 2048) * MB,
  maxExtractedBytes: Number(process.env.MAX_EXTRACTED_MB || 8192) * MB,
  backupCount: Number(process.env.BACKUP_COUNT ?? 3)
}
const parentDir = dirname(config.distribution)
const distName = basename(config.distribution)
// Sur le même disque que la distribution : la bascule se fait par simple renommage.
const backupsDir = resolve(process.env.BACKUP_DIR || join(parentDir, `${distName}-backups`))
const stagingPrefix = `.${distName}-staging-`

/** Fichiers conservés en mode « remplacer » quand l'archive ne les contient pas. */
const CARRY_OVER = ['pack.json', 'launcher']
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i

// ---------- Journal et événements en direct ----------

const history = []
const clients = new Set()
let busy = false

function emit(event) {
  const payload = { time: new Date().toISOString(), ...event }
  if (payload.type === 'log') {
    history.push(payload)
    if (history.length > 500) history.shift()
  }
  const data = `data: ${JSON.stringify(payload)}\n\n`
  for (const res of clients) res.write(data)
}

function log(text, level = 'info') {
  console.log(`[${new Date().toISOString()}] [${level}] ${text}`)
  emit({ type: 'log', level, text })
}

function setBusy(value) {
  busy = value
  emit({ type: 'status', busy })
}

// ---------- Utilitaires ----------

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

function formatSize(bytes) {
  if (bytes >= 1024 * MB) return `${(bytes / 1024 / MB).toFixed(2)} Go`
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} Mo`
  return `${Math.round(bytes / 1024)} Ko`
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '')
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/**
 * Le navigateur renvoie automatiquement le mot de passe Apache : sans cette vérification,
 * n'importe quel site pourrait faire envoyer une archive à l'administrateur connecté (CSRF).
 */
function checkSameOrigin(req) {
  if (req.headers['x-swtdr-admin'] !== '1') throw httpError(403, 'Requête refusée.')
  const origin = req.headers.origin
  if (!origin) return
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  let originHost = ''
  try {
    originHost = new URL(origin).host
  } catch {
    // Origine illisible : refusée ci-dessous.
  }
  if (originHost !== host) throw httpError(403, 'Origine refusée.')
}

// ---------- Archive ----------

function openZip(path) {
  return new Promise((resolvePromise, reject) =>
    yauzl.open(path, { lazyEntries: true, validateEntrySizes: true }, (error, zip) =>
      error ? reject(new Error(`Archive illisible : ${error.message}`)) : resolvePromise(zip)
    )
  )
}

/** Messages de yauzl sur les noms dangereux (« invalid relative path: ../x »…), en français. */
function zipError(error) {
  const match = /^(?:invalid relative path|absolute path|invalid characters in fileName): (.*)$/.exec(error.message)
  return match ? new Error(`Chemin interdit dans l'archive : ${match[1]}`) : error
}

/** Noms des entrées (le répertoire central est lu sans décompresser les données). */
async function listEntries(path) {
  const zip = await openZip(path)
  return new Promise((resolvePromise, reject) => {
    const names = []
    zip.on('entry', (entry) => {
      names.push(entry.fileName)
      zip.readEntry()
    })
    zip.on('end', () => resolvePromise(names))
    zip.on('error', (error) => reject(zipError(error)))
    zip.readEntry()
  })
}

/**
 * Si tout le zip est rangé dans un seul dossier (zip d'un dossier « distribution »),
 * ce dossier est ignoré à l'extraction.
 */
function wrapperPrefix(names) {
  const useful = names.filter((name) => !JUNK.test(name))
  const tops = new Set(useful.map((name) => name.split('/')[0]))
  if (tops.size !== 1) return ''
  const [top] = tops
  const isFolder = useful.every((name) => name.startsWith(`${top}/`))
  const children = new Set(useful.map((name) => name.slice(top.length + 1).split('/')[0]))
  const known = ['pack.json', 'mods', 'resourcepacks', 'servers.dat', 'config']
  return isFolder && known.some((child) => children.has(child)) ? `${top}/` : ''
}

async function extractZip(path, destination, prefix) {
  const zip = await openZip(path)
  const total = zip.entryCount
  let files = 0
  let bytes = 0
  let seen = 0
  let lastReport = Date.now()

  return new Promise((resolvePromise, reject) => {
    let failed = false
    const fail = (error) => {
      if (failed) return
      failed = true
      zip.close()
      reject(error)
    }
    zip.on('error', fail)
    zip.on('end', () => !failed && resolvePromise({ files, bytes }))
    zip.on('entry', async (entry) => {
      try {
        seen++
        const name = entry.fileName.startsWith(prefix) ? entry.fileName.slice(prefix.length) : entry.fileName
        if (!name || JUNK.test(name)) return zip.readEntry()
        // yauzl refuse déjà les chemins absolus et « .. » ; on revérifie la destination.
        const target = resolve(destination, name)
        if (!target.startsWith(destination + sep)) throw new Error(`Chemin interdit dans l'archive : ${entry.fileName}`)
        if (name.endsWith('/')) {
          await mkdir(target, { recursive: true })
          return zip.readEntry()
        }
        bytes += entry.uncompressedSize
        if (bytes > config.maxExtractedBytes) {
          throw new Error(`Archive trop volumineuse une fois décompressée (max ${formatSize(config.maxExtractedBytes)}).`)
        }
        await mkdir(dirname(target), { recursive: true })
        const stream = await new Promise((ok, ko) => zip.openReadStream(entry, (e, s) => (e ? ko(e) : ok(s))))
        await pipeline(stream, createWriteStream(target))
        files++
        if (Date.now() - lastReport > 1500) {
          lastReport = Date.now()
          log(`Extraction : ${seen} / ${total} entrées…`)
        }
        zip.readEntry()
      } catch (error) {
        fail(error)
      }
    })
    zip.readEntry()
  })
}

// ---------- Manifest et bascule ----------

function runGenerator(dir) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [config.manifestScript, dir], { stdio: ['ignore', 'pipe', 'pipe'] })
    // Le dossier temporaire est affiché sous le nom de la distribution, plus parlant.
    const show = (line) => line.split(dir).join(config.distribution)
    createInterface({ input: child.stdout }).on('line', (line) => line.trim() && log(show(line)))
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (line.trim()) log(show(line), line.startsWith('⚠') ? 'warn' : 'error')
    })
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolvePromise() : reject(new Error(`La génération du manifest a échoué (code ${code}).`))
    )
  })
}

async function listBackups() {
  const entries = await readdir(backupsDir).catch(() => [])
  return entries.filter((name) => name.startsWith(`${distName}-`)).sort().reverse()
}

async function swapIn(staging, stamp) {
  let backup = null
  if (await exists(config.distribution)) {
    await mkdir(backupsDir, { recursive: true })
    backup = join(backupsDir, `${distName}-${stamp}`)
    await rename(config.distribution, backup)
  }
  try {
    await rename(staging, config.distribution)
  } catch (error) {
    if (backup) await rename(backup, config.distribution).catch(() => undefined)
    throw error
  }
  if (backup) log(`Ancienne version sauvegardée : ${backup}`)
  for (const old of (await listBackups()).slice(config.backupCount)) {
    await rm(join(backupsDir, old), { recursive: true, force: true })
    log(`Ancienne sauvegarde supprimée : ${old}`)
  }
}

async function processArchive(zipPath, mode) {
  const stamp = timestamp()
  const staging = join(parentDir, `${stagingPrefix}${stamp}`)
  try {
    if (mode === 'merge' && (await exists(config.distribution))) {
      log('Copie de la distribution actuelle (mode fusion)…')
      await cp(config.distribution, staging, { recursive: true })
    } else {
      await mkdir(staging, { recursive: true })
    }

    const names = await listEntries(zipPath)
    const prefix = wrapperPrefix(names)
    if (prefix) log(`Le zip contient un dossier « ${prefix.slice(0, -1)} » : son contenu est extrait à la racine.`)
    log(`Extraction de ${names.length} entrées (${mode === 'merge' ? 'fusion' : 'remplacement'})…`)
    const { files, bytes } = await extractZip(zipPath, staging, prefix)
    log(`${files} fichier(s) extrait(s), ${formatSize(bytes)}.`)

    if (mode === 'replace') {
      for (const name of CARRY_OVER) {
        const from = join(config.distribution, name)
        const to = join(staging, name)
        if (!(await exists(to)) && (await exists(from))) {
          await cp(from, to, { recursive: true })
          log(`${name} conservé depuis la distribution actuelle.`)
        }
      }
    }

    const pack = await readJson(join(staging, 'pack.json'))
    if (!pack) throw new Error('pack.json introuvable : ajoute-le au zip ou au dossier de distribution.')
    if (!Array.isArray(pack.include)) {
      log("pack.json n'a pas de liste « include » : tout le contenu du dossier sera publié.", 'warn')
    }

    log('Génération du manifest…')
    await runGenerator(staging)
    await swapIn(staging, stamp)
    log('Distribution publiée : les joueurs recevront les changements à leur prochain lancement.', 'success')
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    throw error
  }
}

// ---------- Routes ----------

async function status() {
  const manifest = await readJson(join(config.distribution, 'manifest.json'))
  const pack = await readJson(join(config.distribution, 'pack.json'))
  return {
    busy,
    distribution: config.distribution,
    include: Array.isArray(pack?.include) ? pack.include : null,
    manifest: manifest && {
      name: manifest.name,
      minecraft: manifest.minecraft,
      neoforge: manifest.neoforge,
      generatedAt: manifest.generatedAt,
      files: manifest.files?.length ?? 0,
      bytes: (manifest.files ?? []).reduce((sum, file) => sum + (file.size ?? 0), 0)
    },
    backups: await listBackups()
  }
}

function openEvents(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    // no-transform : Apache ne compresse pas (sinon le flux arriverait par paquets).
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no'
  })
  res.write('retry: 3000\n\n')
  for (const event of history) res.write(`data: ${JSON.stringify(event)}\n\n`)
  res.write(`data: ${JSON.stringify({ type: 'status', busy, time: new Date().toISOString() })}\n\n`)
  clients.add(res)
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000)
  req.on('close', () => {
    clearInterval(heartbeat)
    clients.delete(res)
  })
}

async function handleUpload(req, res, url) {
  if (busy) throw httpError(409, 'Une opération est déjà en cours.')
  if (Number(req.headers['content-length'] || 0) > config.maxUploadBytes) {
    throw httpError(413, `Archive trop volumineuse (max ${formatSize(config.maxUploadBytes)}).`)
  }
  const mode = url.searchParams.get('mode') === 'merge' ? 'merge' : 'replace'
  let fileName = 'ressources.zip'
  try {
    fileName = decodeURIComponent(String(req.headers['x-file-name'] || fileName)).replace(/[^\w .()-]/g, '_')
  } catch {
    // Nom illisible : on garde le nom par défaut.
  }
  const zipPath = join(tmpdir(), `swtdr-upload-${timestamp()}.zip`)

  setBusy(true)
  let received = 0
  try {
    log(`Réception de ${fileName}…`)
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length
        if (received > config.maxUploadBytes) {
          callback(httpError(413, `Archive trop volumineuse (max ${formatSize(config.maxUploadBytes)}).`))
        } else callback(null, chunk)
      }
    })
    await pipeline(req, limiter, createWriteStream(zipPath))
    log(`Archive reçue : ${formatSize(received)}.`)
  } catch (error) {
    await rm(zipPath, { force: true })
    log(`Envoi interrompu : ${error.message}`, 'error')
    setBusy(false)
    throw error
  }
  sendJson(res, 202, { ok: true })

  // Le traitement continue en arrière-plan ; la page suit le journal en direct.
  processArchive(zipPath, mode)
    .catch((error) => log(`Échec : ${error.message} — la distribution en ligne n'a pas changé.`, 'error'))
    .finally(async () => {
      await rm(zipPath, { force: true })
      setBusy(false)
    })
}

async function handleRegenerate(res) {
  if (busy) throw httpError(409, 'Une opération est déjà en cours.')
  if (!(await exists(join(config.distribution, 'pack.json')))) {
    throw httpError(400, 'pack.json introuvable dans la distribution.')
  }
  setBusy(true)
  sendJson(res, 202, { ok: true })
  log('Régénération du manifest de la distribution actuelle…')
  runGenerator(config.distribution)
    .then(() => log('Manifest régénéré.', 'success'))
    .catch((error) => log(`Échec : ${error.message}`, 'error'))
    .finally(() => setBusy(false))
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const route = `${req.method} ${url.pathname}`
    if (route === 'GET /' || route === 'GET /index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return createReadStream(join(here, 'public', 'index.html')).pipe(res)
    }
    if (route === 'GET /api/status') return sendJson(res, 200, await status())
    if (route === 'GET /api/events') return openEvents(req, res)
    if (route === 'POST /api/upload') {
      checkSameOrigin(req)
      return await handleUpload(req, res, url)
    }
    if (route === 'POST /api/regenerate') {
      checkSameOrigin(req)
      return await handleRegenerate(res)
    }
    sendJson(res, 404, { error: 'Introuvable.' })
  } catch (error) {
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.message })
    else res.end()
    // Corps de requête non lu (refus avant l'envoi) : on coupe la connexion.
    if (!req.complete) req.destroy()
  }
})

// Envois volumineux : jusqu'à une heure pour recevoir la requête.
server.requestTimeout = 60 * 60 * 1000
server.headersTimeout = 60 * 1000

async function start() {
  if (!(await exists(config.manifestScript))) {
    console.error(`Script de manifest introuvable : ${config.manifestScript} (variable MANIFEST_SCRIPT).`)
    process.exit(1)
  }
  // Dossiers temporaires laissés par un arrêt brutal.
  for (const name of await readdir(parentDir).catch(() => [])) {
    if (name.startsWith(stagingPrefix)) await rm(join(parentDir, name), { recursive: true, force: true })
  }
  server.listen(config.port, config.host, () => {
    log(`Administration prête sur http://${config.host}:${config.port} — distribution : ${config.distribution}`)
  })
}

void start()
