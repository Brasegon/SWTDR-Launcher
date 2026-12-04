#!/usr/bin/env node
/**
 * Génère le manifest.json lu par le launcher à partir d'un dossier de distribution.
 *
 *   node tools/generate-manifest.mjs [dossier]      (par défaut : ./distribution)
 *
 * Le dossier reproduit l'arborescence du dossier du jeu (mods/, resourcepacks/, …) et contient
 * un pack.json qui décrit le serveur. Le manifest est écrit à la racine du dossier, avec
 * des URL relatives : il suffit de mettre le dossier en ligne tel quel (nginx, S3, GitHub
 * Pages…) et d'indiquer l'URL de manifest.json dans launcher.config.json.
 *
 * Si pack.json contient « include », seuls ces fichiers sont publiés et tout le reste du
 * dossier (hors pack.json, manifest.json et « ignore ») est SUPPRIMÉ : un zip d'instance
 * complet (config/, saves/, logs/…) est ainsi nettoyé à chaque génération.
 *
 * Aucune dépendance : ce script peut être copié et exécuté directement sur le serveur.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const RESERVED = new Set(['pack.json', 'manifest.json', 'manifest.json.tmp'])
/** Jamais publiés ni supprimés. launcher/ contient les mises à jour du launcher. */
const DEFAULT_IGNORE = ['launcher', '.git', '**/.DS_Store', '**/Thumbs.db', '**/desktop.ini', '**/.gitkeep']

function fail(message) {
  console.error(`✖ ${message}`)
  process.exit(1)
}

/** Glob simple (`*`, `?`, `**` pour n'importe quelle profondeur de dossiers) vers une RegExp. */
function globSource(glob) {
  let source = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        source += '(?:.*/)?'
        i += 2
      } else {
        source += '.*'
        i += 1
      }
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return source
}

/** Un motif couvre aussi tout ce qu'il contient : `mods` équivaut à `mods/**`. */
function compilePatterns(key, patterns) {
  if (!Array.isArray(patterns) || patterns.some((p) => typeof p !== 'string' || !p.trim())) {
    fail(`pack.json : « ${key} » doit être une liste de chemins.`)
  }
  return patterns.map((pattern) => {
    const glob = pattern.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')
    return { pattern, re: new RegExp(`^(?:${globSource(glob)})(?:/.*)?$`, 'i') }
  })
}

function matches(patterns, path) {
  return patterns.some(({ re }) => re.test(path))
}

async function sha1(file) {
  const hash = createHash('sha1')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** Fichiers et dossiers (chemins relatifs avec des `/`, dossiers parents avant leurs enfants). */
async function walk(root) {
  const files = []
  const dirs = []
  const visit = async (relative) => {
    for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        dirs.push(path)
        await visit(path)
      } else if (entry.isFile()) {
        files.push(path)
      }
    }
  }
  await visit('')
  return { files, dirs }
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`
}

/** Une ligne par dossier de premier niveau (ou par fichier à la racine). */
function printByFolder(files) {
  const byFolder = new Map()
  for (const file of files) {
    const folder = file.path.includes('/') ? `${file.path.split('/')[0]}/` : file.path
    const entry = byFolder.get(folder) ?? { count: 0, size: 0 }
    entry.count++
    entry.size += file.size
    byFolder.set(folder, entry)
  }
  for (const [folder, { count, size }] of byFolder) {
    const label = `${count} fichier${count > 1 ? 's' : ''}`
    console.log(`    ${folder.padEnd(24)} ${label.padStart(13)}  ${formatSize(size).padStart(10)}`)
  }
}

const dir = resolve(process.argv[2] ?? 'distribution')
let pack
try {
  pack = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8'))
} catch (error) {
  fail(`Impossible de lire ${join(dir, 'pack.json')} : ${error.message}`)
}

for (const key of ['name', 'minecraft', 'neoforge']) {
  if (typeof pack[key] !== 'string' || !pack[key]) fail(`pack.json : le champ « ${key} » est obligatoire.`)
}
if (pack.server !== undefined) {
  if (typeof pack.server?.host !== 'string' || !pack.server.host) fail('pack.json : « server.host » est obligatoire.')
  if (pack.server.port !== undefined && !Number.isInteger(pack.server.port)) fail('pack.json : « server.port » doit être un nombre.')
}
const managedDirs = pack.managedDirs ?? ['mods']
if (!Array.isArray(managedDirs) || managedDirs.some((d) => typeof d !== 'string')) {
  fail('pack.json : « managedDirs » doit être une liste de dossiers.')
}

const ignore = compilePatterns('ignore', [...DEFAULT_IGNORE, ...(pack.ignore ?? [])])
const preserve = compilePatterns('preserve', pack.preserve ?? [])
const include = pack.include === undefined ? null : compilePatterns('include', pack.include)
if (include?.length === 0) fail('pack.json : « include » est vide : rien ne serait publié et tout le dossier serait supprimé.')

const { files: found, dirs } = await walk(dir)
const paths = []
const unwanted = []
for (const path of found) {
  if (RESERVED.has(path) || matches(ignore, path)) continue
  if (include && !matches(include, path)) unwanted.push(path)
  else paths.push(path)
}
paths.sort((a, b) => a.localeCompare(b))

const files = []
for (const path of paths) {
  const full = join(dir, ...path.split('/'))
  const { size } = await stat(full)
  files.push({
    path,
    url: path.split('/').map(encodeURIComponent).join('/'),
    sha1: await sha1(full),
    size,
    ...(matches(preserve, path) ? { preserve: true } : {})
  })
}

const manifest = {
  formatVersion: 1,
  name: pack.name,
  minecraft: pack.minecraft,
  neoforge: pack.neoforge,
  ...(pack.server ? { server: pack.server } : {}),
  managedDirs,
  generatedAt: new Date().toISOString(),
  files
}
// Écriture atomique : un joueur ne télécharge jamais un manifest à moitié écrit.
const manifestPath = join(dir, 'manifest.json')
await writeFile(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`)
await rename(`${manifestPath}.tmp`, manifestPath)

const total = files.reduce((sum, file) => sum + file.size, 0)
console.log(`✔ ${manifestPath}`)
console.log(`  ${pack.name} — Minecraft ${pack.minecraft}, NeoForge ${pack.neoforge}`)
console.log(`  ${files.length} fichiers, ${formatSize(total)}`)
printByFolder(files)
const preserved = files.filter((file) => file.preserve).length
if (preserved) console.log(`  ${preserved} fichier(s) « preserve » : installés seulement s'ils sont absents.`)
console.log(`  Dossiers gérés (fichiers non listés supprimés chez les joueurs) : ${managedDirs.join(', ') || 'aucun'}`)
for (const managed of managedDirs) {
  if (!files.some((file) => file.path.startsWith(`${managed}/`))) {
    console.warn(`⚠ Le dossier géré « ${managed} » est vide : son contenu sera supprimé chez les joueurs.`)
  }
}

// Nettoyage, une fois le nouveau manifest en place : il ne référence aucun de ces fichiers.
if (include) {
  console.log(`  Contenu publié (include) : ${include.map(({ pattern }) => pattern).join(', ')}`)
  for (const { pattern, re } of include) {
    if (!paths.some((path) => re.test(path))) {
      console.warn(`⚠ « ${pattern} » (include) ne correspond à aucun fichier : vérifie l'orthographe si c'est inattendu.`)
    }
  }

  const removed = []
  for (const path of unwanted) {
    const full = join(dir, ...path.split('/'))
    const { size } = await stat(full)
    await rm(full, { force: true })
    removed.push({ path, size })
  }
  // Dossiers vides (vidés ci-dessus, ou déjà vides : saves/, screenshots/…), les plus profonds
  // d'abord. Ceux des motifs include/ignore sont gardés, et rmdir refuse un dossier non vide.
  let removedDirs = 0
  for (const path of dirs.reverse()) {
    if (matches(ignore, `${path}/`) || matches(include, `${path}/`)) continue
    try {
      await rmdir(join(dir, ...path.split('/')))
      removedDirs++
    } catch {
      // Dossier non vide : il contient des fichiers publiés ou ignorés.
    }
  }

  if (removed.length || removedDirs) {
    const size = removed.reduce((sum, file) => sum + file.size, 0)
    const folders = removedDirs ? `, ${removedDirs} dossier(s) vide(s)` : ''
    console.log(`🗑 Nettoyage : ${removed.length} fichier(s) hors « include » supprimé(s) (${formatSize(size)})${folders}`)
    printByFolder(removed)
  } else {
    console.log('  Nettoyage : rien à supprimer.')
  }
}
