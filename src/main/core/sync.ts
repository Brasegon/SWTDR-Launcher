import type { Dirent } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ManifestFile, ServerManifest } from '../../shared/manifest'
import { assertSecureUrl, downloadAll, type DownloadTask } from './http'
import { mapLimit, readJsonFile, sha1File, writeJsonFile } from './fsutil'
import type { ProgressFn } from './paths'

interface SyncEntry {
  path: string
  sha1: string
  size: number
  mtimeMs: number
}

/** Fichiers installés par le launcher, avec un cache des empreintes (évite de tout re-hasher). */
interface SyncState {
  files: Record<string, SyncEntry>
}

export interface SyncResult {
  downloaded: string[]
  removed: string[]
}

const caseInsensitiveFs = process.platform !== 'linux'

function keyOf(relativePath: string): string {
  return caseInsensitiveFs ? relativePath.toLowerCase() : relativePath
}

function absolute(gameDir: string, relativePath: string): string {
  return join(gameDir, ...relativePath.split('/'))
}

/** Liste récursive des fichiers d'un dossier (chemins relatifs au dossier du jeu). */
async function listFiles(gameDir: string, dir: string): Promise<string[]> {
  const result: string[] = []
  const walk = async (relativeDir: string): Promise<void> => {
    const entries = await readdir(absolute(gameDir, relativeDir), { withFileTypes: true }).catch(
      () => [] as Dirent[]
    )
    for (const entry of entries) {
      const relativePath = `${relativeDir}/${entry.name}`
      // Les dossiers cachés (caches créés par certains mods) sont ignorés.
      if (entry.isDirectory() && !entry.name.startsWith('.')) await walk(relativePath)
      else if (entry.isFile()) result.push(relativePath)
    }
  }
  await walk(dir)
  return result
}

/**
 * Synchronise le dossier du jeu avec le manifest du serveur :
 * - télécharge les fichiers absents ou modifiés ;
 * - supprime les fichiers retirés du manifest et tout fichier inconnu des dossiers gérés.
 */
export async function syncServerFiles(options: {
  manifest: ServerManifest
  manifestUrl: string
  gameDir: string
  stateFile: string
  progress: ProgressFn
  verify?: boolean
  signal?: AbortSignal
}): Promise<SyncResult> {
  const { manifest, gameDir, progress } = options
  const previous = (await readJsonFile<SyncState>(options.stateFile)) ?? { files: {} }
  const next: SyncState = { files: {} }
  const wanted = new Map(manifest.files.map((file) => [keyOf(file.path), file]))
  const toDownload: Array<DownloadTask & { file: ManifestFile }> = []

  let checked = 0
  await mapLimit(manifest.files, 16, async (file) => {
    const dest = absolute(gameDir, file.path)
    const info = await stat(dest).catch(() => null)
    progress({
      label: 'Vérification des ressources du serveur',
      current: ++checked,
      total: manifest.files.length,
      unit: 'items'
    })
    if (info?.isDirectory()) throw new Error(`Conflit : « ${file.path} » est un dossier sur le disque.`)
    // Fichier « preserve » déjà présent : la version du joueur est conservée.
    if (info && file.preserve) return

    if (info && info.size === file.size) {
      const cached = previous.files[keyOf(file.path)]
      const sha1 =
        !options.verify && cached?.size === info.size && cached.mtimeMs === info.mtimeMs
          ? cached.sha1
          : await sha1File(dest)
      if (sha1 === file.sha1) {
        next.files[keyOf(file.path)] = { path: file.path, sha1, size: info.size, mtimeMs: info.mtimeMs }
        return
      }
    }
    toDownload.push({
      url: assertSecureUrl(new URL(file.url, options.manifestUrl).href),
      dest,
      sha1: file.sha1,
      size: file.size,
      file
    })
  })

  await downloadAll(toDownload, {
    concurrency: 8,
    signal: options.signal,
    onProgress: (current, total) =>
      progress({ label: 'Téléchargement des ressources du serveur', current, total, unit: 'bytes' })
  })
  for (const { file, dest } of toDownload) {
    if (file.preserve) continue
    const info = await stat(dest)
    next.files[keyOf(file.path)] = { path: file.path, sha1: file.sha1, size: info.size, mtimeMs: info.mtimeMs }
  }

  const removed = new Set<string>()
  // Fichiers installés précédemment par le launcher puis retirés du manifest.
  for (const [key, entry] of Object.entries(previous.files)) {
    if (!wanted.has(key)) removed.add(entry.path)
  }
  // Dossiers gérés (ex. mods) : tout fichier qui n'est pas dans le manifest est supprimé.
  for (const dir of manifest.managedDirs) {
    for (const relativePath of await listFiles(gameDir, dir)) {
      if (!wanted.has(keyOf(relativePath))) removed.add(relativePath)
    }
  }
  for (const relativePath of removed) await rm(absolute(gameDir, relativePath), { force: true })

  await writeJsonFile(options.stateFile, next)
  return { downloaded: toDownload.map((task) => task.file.path), removed: [...removed] }
}
