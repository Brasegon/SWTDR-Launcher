import { chmod, mkdir, rm, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { downloadAll, fetchJson, filterInvalid, type DownloadTask } from './http'
import { pathExists, readJsonFile, writeJsonFile } from './fsutil'
import type { ProgressFn } from './paths'

/** Index des runtimes Java distribués par Mojang (le même que le launcher officiel). */
const RUNTIME_INDEX_URL =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'

interface RuntimeIndex {
  [platform: string]: {
    [component: string]: Array<{
      manifest: { sha1: string; size: number; url: string }
      version: { name: string; released: string }
    }>
  }
}

type RuntimeFile =
  | {
      type: 'file'
      executable?: boolean
      downloads: { raw: { sha1: string; size: number; url: string } }
    }
  | { type: 'directory' }
  | { type: 'link'; target: string }

interface RuntimeManifest {
  files: Record<string, RuntimeFile>
}

interface RuntimeMarker {
  manifestSha1: string
  version: string
}

export interface JavaRuntime {
  /** Exécutable console (utilisé pour l'installation de NeoForge). */
  java: string
  /** Exécutable sans console (utilisé pour lancer le jeu). */
  javaw: string
  version: string
}

function runtimePlatform(): string {
  const { platform, arch } = process
  if (platform === 'win32') {
    return arch === 'arm64' ? 'windows-arm64' : arch === 'ia32' ? 'windows-x86' : 'windows-x64'
  }
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-os-arm64' : 'mac-os'
  if (platform === 'linux' && (arch === 'x64' || arch === 'ia32')) {
    return arch === 'x64' ? 'linux' : 'linux-i386'
  }
  throw new Error(`Plateforme non supportée par les runtimes Java de Mojang : ${platform}/${arch}`)
}

function executables(home: string): { java: string; javaw: string } {
  if (process.platform === 'win32') {
    return { java: join(home, 'bin', 'java.exe'), javaw: join(home, 'bin', 'javaw.exe') }
  }
  const bin =
    process.platform === 'darwin'
      ? join(home, 'jre.bundle', 'Contents', 'Home', 'bin', 'java')
      : join(home, 'bin', 'java')
  return { java: bin, javaw: bin }
}

/**
 * Installe (ou vérifie) le runtime Java demandé par la version de Minecraft,
 * par exemple `java-runtime-delta` (Java 21) pour la 1.21.1.
 */
export async function ensureJavaRuntime(
  component: string,
  runtimeDir: string,
  progress: ProgressFn,
  options: { verify?: boolean; signal?: AbortSignal } = {}
): Promise<JavaRuntime> {
  const home = join(runtimeDir, component)
  const markerFile = join(home, '.launcher-runtime.json')
  const marker = await readJsonFile<RuntimeMarker>(markerFile)
  const exe = executables(home)

  progress({ label: 'Vérification de Java…' })
  let index: RuntimeIndex
  try {
    index = await fetchJson<RuntimeIndex>(RUNTIME_INDEX_URL, options.signal)
  } catch (error) {
    // Hors-ligne : on se contente du runtime déjà installé.
    if (marker && (await pathExists(exe.java))) return { ...exe, version: marker.version }
    throw error
  }

  const platform = runtimePlatform()
  const entry = index[platform]?.[component]?.[0]
  if (!entry) throw new Error(`Le runtime Java « ${component} » n'est pas disponible pour ${platform}.`)
  const runtime: JavaRuntime = { ...exe, version: entry.version.name }

  if (!options.verify && marker?.manifestSha1 === entry.manifest.sha1 && (await pathExists(exe.java))) {
    return runtime
  }

  progress({ label: `Préparation de Java ${entry.version.name}…` })
  const manifest = await fetchJson<RuntimeManifest>(entry.manifest.url, options.signal)
  const files = Object.entries(manifest.files)

  for (const [relative, file] of files) {
    if (file.type === 'directory') await mkdir(join(home, relative), { recursive: true })
  }

  const tasks: DownloadTask[] = []
  for (const [relative, file] of files) {
    if (file.type !== 'file') continue
    const { url, sha1, size } = file.downloads.raw
    tasks.push({ url, sha1, size, dest: join(home, relative) })
  }
  const missing = await filterInvalid(tasks, true)
  await downloadAll(missing, {
    concurrency: 16,
    signal: options.signal,
    onProgress: (current, total) =>
      progress({ label: `Téléchargement de Java ${entry.version.name}`, current, total, unit: 'bytes' })
  })

  if (process.platform !== 'win32') {
    for (const [relative, file] of files) {
      const target = join(home, relative)
      if (file.type === 'file' && file.executable) await chmod(target, 0o755)
      if (file.type === 'link') {
        await rm(target, { force: true })
        await mkdir(dirname(target), { recursive: true })
        await symlink(file.target, target)
      }
    }
  }

  await writeJsonFile(markerFile, { manifestSha1: entry.manifest.sha1, version: entry.version.name })
  return runtime
}
