import { join } from 'node:path'
import { downloadAll, downloadFile, fetchJson, filterInvalid, type DownloadTask } from './http'
import { isValidFile, readJsonFile } from './fsutil'
import { libraryArtifact } from './maven'
import type { GamePaths, ProgressFn } from './paths'
import { isAllowed } from './rules'
import type { Library, VersionJson } from './versionJson'

const VERSION_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const RESOURCES_URL = 'https://resources.download.minecraft.net'

interface VersionManifest {
  versions: Array<{ id: string; url: string; sha1: string }>
}

interface AssetIndex {
  objects: Record<string, { hash: string; size: number }>
}

export function versionJsonPath(paths: GamePaths, id: string): string {
  return join(paths.versions, id, `${id}.json`)
}

export function versionJarPath(paths: GamePaths, id: string): string {
  return join(paths.versions, id, `${id}.jar`)
}

/** Récupère le fichier de version vanilla (depuis le disque, ou depuis Mojang). */
export async function resolveVanillaVersion(
  versionId: string,
  paths: GamePaths,
  options: { verify?: boolean; signal?: AbortSignal } = {}
): Promise<VersionJson> {
  const file = versionJsonPath(paths, versionId)
  const existing = await readJsonFile<VersionJson>(file)
  if (existing && !options.verify) return existing

  try {
    const manifest = await fetchJson<VersionManifest>(VERSION_MANIFEST_URL, options.signal)
    const entry = manifest.versions.find((version) => version.id === versionId)
    if (!entry) throw new Error(`Version de Minecraft inconnue : ${versionId}`)
    if (!(await isValidFile(file, { sha1: entry.sha1 }, true))) {
      await downloadFile({ url: entry.url, dest: file, sha1: entry.sha1 }, undefined, options.signal)
    }
  } catch (error) {
    if (existing) return existing
    throw error
  }
  const version = await readJsonFile<VersionJson>(file)
  if (!version) throw new Error(`Fichier de version illisible : ${file}`)
  return version
}

/** Tâches de téléchargement des librairies autorisées sur ce système. */
export function libraryTasks(libraries: readonly Library[], librariesDir: string): DownloadTask[] {
  const tasks: DownloadTask[] = []
  for (const library of libraries) {
    if (!isAllowed(library.rules)) continue
    const artifact = libraryArtifact(library)
    // Sans URL, le fichier est produit par l'installation (ex. jar patché de NeoForge).
    if (!artifact.url) continue
    tasks.push({
      url: artifact.url,
      dest: join(librariesDir, artifact.path),
      sha1: artifact.sha1,
      size: artifact.size
    })
  }
  return tasks
}

/** Télécharge le client, les librairies et les assets d'une version vanilla. */
export async function installVanillaFiles(
  version: VersionJson,
  paths: GamePaths,
  progress: ProgressFn,
  options: { verify?: boolean; signal?: AbortSignal } = {}
): Promise<void> {
  const client = version.downloads?.client
  const assetIndex = version.assetIndex
  if (!client || !assetIndex) throw new Error(`Fichier de version incomplet : ${version.id}`)

  progress({ label: 'Vérification des fichiers de Minecraft…' })
  const indexFile = join(paths.assets, 'indexes', `${assetIndex.id}.json`)
  if (!(await isValidFile(indexFile, assetIndex, true))) {
    await downloadFile(
      { url: assetIndex.url, dest: indexFile, sha1: assetIndex.sha1, size: assetIndex.size },
      undefined,
      options.signal
    )
  }
  const index = await readJsonFile<AssetIndex>(indexFile)
  if (!index) throw new Error(`Index des assets illisible : ${indexFile}`)

  const tasks: DownloadTask[] = [
    { url: client.url, dest: versionJarPath(paths, version.id), sha1: client.sha1, size: client.size },
    ...libraryTasks(version.libraries, paths.libraries)
  ]
  for (const { hash, size } of Object.values(index.objects)) {
    const prefix = hash.slice(0, 2)
    tasks.push({
      url: `${RESOURCES_URL}/${prefix}/${hash}`,
      dest: join(paths.assets, 'objects', prefix, hash),
      sha1: hash,
      size
    })
  }

  const missing = await filterInvalid(tasks, options.verify ?? false)
  await downloadAll(missing, {
    concurrency: 16,
    signal: options.signal,
    onProgress: (current, total) =>
      progress({ label: 'Téléchargement de Minecraft', current, total, unit: 'bytes' })
  })
}
