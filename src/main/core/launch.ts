import { spawn, type ChildProcess } from 'node:child_process'
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { libraryArtifact, libraryKey } from './maven'
import { versionJarPath } from './minecraft'
import type { GamePaths } from './paths'
import { expandArguments, isAllowed, type Features } from './rules'
import type { VersionJson } from './versionJson'

export interface LaunchAccount {
  name: string
  uuid: string
  accessToken: string
  xuid?: string
  userType: 'msa' | 'legacy'
}

export interface LaunchOptions {
  paths: GamePaths
  vanilla: VersionJson
  /** Version à lancer (NeoForge), qui hérite de `vanilla`. */
  version: VersionJson
  account: LaunchAccount
  memoryMb: number
  jvmArgs: string[]
  /** `hôte:port` du serveur à rejoindre directement (Quick Play). */
  quickPlayServer?: string
  launcherName: string
  launcherVersion: string
}

export interface LaunchCommand {
  jvmArgs: string[]
  mainClass: string
  gameArgs: string[]
}

/** Réglages du ramasse-miettes recommandés par le launcher officiel. */
const DEFAULT_JVM_ARGS = [
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:+UseG1GC',
  '-XX:G1NewSizePercent=20',
  '-XX:G1ReservePercent=20',
  '-XX:MaxGCPauseMillis=50',
  '-XX:G1HeapRegionSize=32M'
]

async function copyIfChanged(source: string, target: string): Promise<void> {
  const [from, to] = await Promise.all([stat(source), stat(target).catch(() => null)])
  if (to?.size === from.size) return
  await mkdir(dirname(target), { recursive: true })
  await copyFile(source, target)
}

/** Retire les options suivies d'une valeur vide (ex. `--xuid ""` en hors-ligne). */
function dropEmptyOptions(args: string[]): string[] {
  const result: string[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--') && args[i + 1] === '') {
      i++
      continue
    }
    result.push(args[i])
  }
  return result
}

/** Découpe une chaîne d'arguments en respectant les guillemets. */
export function splitArguments(input: string): string[] {
  const result: string[] = []
  for (const match of input.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    result.push(match[1] ?? match[2] ?? match[3])
  }
  return result
}

export async function buildLaunchCommand(options: LaunchOptions): Promise<LaunchCommand> {
  const { paths, vanilla, version, account } = options
  const chain = version.id === vanilla.id ? [vanilla] : [vanilla, version]

  // NeoForge attend une copie du client nommée comme la version (cf. -DignoreList).
  const versionJar = versionJarPath(paths, version.id)
  if (version.id !== vanilla.id) await copyIfChanged(versionJarPath(paths, vanilla.id), versionJar)
  const nativesDir = join(paths.versions, version.id, 'natives')
  await mkdir(nativesDir, { recursive: true })
  await mkdir(paths.gameDir, { recursive: true })

  // Classpath : les librairies de la version enfant sont prioritaires, sans doublons.
  const seen = new Set<string>()
  const classpath: string[] = []
  for (const library of [...chain].reverse().flatMap((v) => v.libraries)) {
    if (!isAllowed(library.rules)) continue
    const key = libraryKey(library.name)
    if (seen.has(key)) continue
    seen.add(key)
    classpath.push(join(paths.libraries, libraryArtifact(library).path))
  }
  classpath.push(versionJar)

  const features: Features = {
    is_demo_user: false,
    has_custom_resolution: false,
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: Boolean(options.quickPlayServer),
    is_quick_play_realms: false
  }
  const variables: Record<string, string> = {
    auth_player_name: account.name,
    version_name: version.id,
    game_directory: paths.gameDir,
    assets_root: paths.assets,
    assets_index_name: vanilla.assetIndex?.id ?? vanilla.assets ?? '',
    auth_uuid: account.uuid.replace(/-/g, ''),
    auth_access_token: account.accessToken,
    auth_session: account.accessToken,
    auth_xuid: account.xuid ?? '',
    clientid: '',
    user_type: account.userType,
    user_properties: '{}',
    version_type: vanilla.type ?? 'release',
    natives_directory: nativesDir,
    launcher_name: options.launcherName,
    launcher_version: options.launcherVersion,
    classpath: classpath.join(delimiter),
    classpath_separator: delimiter,
    library_directory: paths.libraries,
    quickPlayMultiplayer: options.quickPlayServer ?? ''
  }

  const memory = Math.max(512, Math.round(options.memoryMb))
  return {
    jvmArgs: [
      `-Xmx${memory}M`,
      `-Xms${Math.min(memory, 1024)}M`,
      ...DEFAULT_JVM_ARGS,
      ...options.jvmArgs,
      ...expandArguments(
        chain.flatMap((v) => v.arguments?.jvm ?? []),
        features,
        variables
      )
    ],
    mainClass: version.mainClass,
    gameArgs: dropEmptyOptions(
      expandArguments(
        chain.flatMap((v) => v.arguments?.game ?? []),
        features,
        variables
      )
    )
  }
}

/**
 * Assemble la ligne de commande. Sous Windows, si elle dépasse la limite de
 * 32 767 caractères, les arguments JVM passent par un fichier `@argfile`.
 */
export async function toCommandLine(command: LaunchCommand, argFile: string): Promise<string[]> {
  const args = [...command.jvmArgs, command.mainClass, ...command.gameArgs]
  const length = args.reduce((sum, arg) => sum + arg.length + 3, 0)
  if (process.platform !== 'win32' || length < 30_000) return args

  const quote = (arg: string): string => `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  await writeFile(argFile, command.jvmArgs.map(quote).join('\n'))
  return [`@${argFile}`, command.mainClass, ...command.gameArgs]
}

/** Masque le jeton d'accès pour les logs. */
export function maskSecrets(args: readonly string[]): string[] {
  return args.map((arg, i) => (args[i - 1] === '--accessToken' ? '********' : arg))
}

export function spawnGame(java: string, args: string[], cwd: string, detached: boolean): ChildProcess {
  return spawn(java, args, {
    cwd,
    detached,
    // Ne pas utiliser windowsHide : Windows masquerait aussi la première fenêtre du jeu.
    windowsHide: false,
    stdio: detached ? 'ignore' : ['ignore', 'pipe', 'pipe']
  })
}
