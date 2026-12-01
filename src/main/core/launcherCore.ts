import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { parseManifest, type ServerManifest } from '../../shared/manifest'
import type { ProgressEvent } from '../../shared/types'
import { errorMessage, readJsonFile, writeJsonFile } from './fsutil'
import { assertSecureUrl, fetchJson, HttpError } from './http'
import { ensureJavaRuntime, type JavaRuntime } from './java'
import {
  buildLaunchCommand,
  maskSecrets,
  spawnGame,
  splitArguments,
  toCommandLine,
  type LaunchAccount
} from './launch'
import { installVanillaFiles, resolveVanillaVersion } from './minecraft'
import { installNeoForge } from './neoforge'
import type { GamePaths, ProgressFn } from './paths'
import { syncServerFiles } from './sync'
import type { VersionJson } from './versionJson'

export interface PreparedGame {
  manifest: ServerManifest
  java: JavaRuntime
  vanilla: VersionJson
  version: VersionJson
}

type Logger = (line: string) => void

function manifestCacheFile(paths: GamePaths): string {
  return join(paths.state, 'manifest.json')
}

/** Manifest mis en cache lors de la dernière synchronisation réussie. */
export async function readCachedManifest(paths: GamePaths): Promise<ServerManifest | null> {
  const raw = await readJsonFile<unknown>(manifestCacheFile(paths))
  if (!raw) return null
  try {
    return parseManifest(raw)
  } catch {
    return null
  }
}

/**
 * Télécharge le manifest du serveur. En cas de problème réseau, le dernier
 * manifest connu est utilisé pour permettre de jouer quand même.
 */
export async function loadManifest(
  url: string,
  paths: GamePaths,
  options: { signal?: AbortSignal; log?: Logger } = {}
): Promise<ServerManifest> {
  assertSecureUrl(url)
  let raw: unknown
  try {
    raw = await fetchJson<unknown>(url, options.signal)
  } catch (error) {
    const cached = await readCachedManifest(paths)
    const offline = !(error instanceof HttpError) || error.status >= 500
    if (cached && offline) {
      options.log?.(`Manifest injoignable (${errorMessage(error)}), utilisation du cache.`)
      return cached
    }
    throw new Error(`Impossible de récupérer les informations du serveur : ${errorMessage(error)}`)
  }
  const manifest = parseManifest(raw)
  await writeJsonFile(manifestCacheFile(paths), raw)
  return manifest
}

/** Installe ou met à jour tout ce qu'il faut pour jouer. */
export async function prepareGame(options: {
  manifestUrl: string
  paths: GamePaths
  verify?: boolean
  signal?: AbortSignal
  onProgress: (event: ProgressEvent) => void
  log?: Logger
}): Promise<PreparedGame> {
  const { paths, verify, signal, log } = options
  const totalSteps = 5
  const step =
    (index: number): ProgressFn =>
    (update) =>
      options.onProgress({ step: index, totalSteps, ...update })

  step(1)({ label: 'Récupération des informations du serveur…' })
  const manifest = await loadManifest(options.manifestUrl, paths, { signal, log })
  const vanilla = await resolveVanillaVersion(manifest.minecraft, paths, { verify, signal })

  const component = vanilla.javaVersion?.component ?? 'java-runtime-delta'
  const java = await ensureJavaRuntime(component, paths.runtime, step(2), { verify, signal })
  log?.(`Java ${java.version} : ${java.java}`)

  await installVanillaFiles(vanilla, paths, step(3), { verify, signal })

  const version = await installNeoForge({
    version: manifest.neoforge,
    minecraftVersion: manifest.minecraft,
    paths,
    java: java.java,
    progress: step(4),
    verify,
    signal,
    log
  })

  const sync = await syncServerFiles({
    manifest,
    manifestUrl: options.manifestUrl,
    gameDir: paths.gameDir,
    stateFile: join(paths.state, 'sync-state.json'),
    progress: step(5),
    verify,
    signal
  })
  if (sync.downloaded.length) log?.(`Ressources téléchargées : ${sync.downloaded.join(', ')}`)
  if (sync.removed.length) log?.(`Ressources supprimées : ${sync.removed.join(', ')}`)

  return { manifest, java, vanilla, version }
}

export async function launchPreparedGame(
  prepared: PreparedGame,
  options: {
    paths: GamePaths
    account: LaunchAccount
    memoryMb: number
    jvmArgs: string
    autoConnect: boolean
    /** Processus détaché : le jeu survit à la fermeture du launcher. */
    detached: boolean
    launcherName: string
    launcherVersion: string
    log?: Logger
  }
): Promise<ChildProcess> {
  const server = prepared.manifest.server
  const command = await buildLaunchCommand({
    paths: options.paths,
    vanilla: prepared.vanilla,
    version: prepared.version,
    account: options.account,
    memoryMb: options.memoryMb,
    jvmArgs: splitArguments(options.jvmArgs),
    quickPlayServer:
      options.autoConnect && server ? `${server.host}:${server.port ?? 25565}` : undefined,
    launcherName: options.launcherName,
    launcherVersion: options.launcherVersion
  })
  const argFile = join(options.paths.versions, prepared.version.id, 'jvm-args.txt')
  const args = await toCommandLine(command, argFile)
  options.log?.(`Lancement : ${prepared.java.javaw} ${maskSecrets(args).join(' ')}`)
  return spawnGame(prepared.java.javaw, args, options.paths.gameDir, options.detached)
}
