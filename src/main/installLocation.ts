import { app } from 'electron'
import { cp, mkdir, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import config from '../../launcher.config.json'
import type { InstallDirectoryChange } from '../shared/types'
import { errorMessage, pathExists, writeJsonFile } from './core/fsutil'
import { createGamePaths, type GamePaths } from './core/paths'
import { closeLogger, initLogger, log } from './logger'
import { getStoredInstallDirectory, setStoredInstallDirectory } from './settings'

/** Fichier qui identifie un dossier d'installation du launcher. */
const MARKER = '.launcher-install.json'

let current: GamePaths | null = null
let changing = false

export function defaultInstallDirectory(): string {
  return join(app.getPath('appData'), config.gameDirectoryName)
}

/** `LAUNCHER_INSTALL_DIR` impose un dossier d'installation (tests, développement). */
function forcedInstallDirectory(): string | undefined {
  return process.env.LAUNCHER_INSTALL_DIR || undefined
}

export function getPaths(): GamePaths {
  if (!current) throw new Error("Le dossier d'installation n'est pas encore initialisé.")
  return current
}

export function isChangingInstallDirectory(): boolean {
  return changing
}

export function logsDirectory(paths: GamePaths): string {
  return join(paths.gameDir, 'logs')
}

async function markInstallation(root: string): Promise<void> {
  const file = join(root, MARKER)
  if (!(await pathExists(file))) {
    await writeJsonFile(file, { launcher: config.shortName, createdAt: new Date().toISOString() })
  }
}

/** Lit le dossier choisi par le joueur (ou celui par défaut). */
export async function initInstallLocation(): Promise<GamePaths> {
  current = createGamePaths(
    forcedInstallDirectory() ?? (await getStoredInstallDirectory()) ?? defaultInstallDirectory()
  )
  if (await pathExists(current.root)) await markInstallation(current.root).catch(() => undefined)
  return current
}

/** Crée le dossier d'installation avant de préparer le jeu. */
export async function ensureInstallRoot(paths: GamePaths): Promise<void> {
  try {
    await mkdir(paths.root, { recursive: true })
    await markInstallation(paths.root)
  } catch (error) {
    throw new Error(
      `Le dossier d'installation ${paths.root} est inaccessible (${errorMessage(error)}). Choisis-en un autre dans les paramètres.`
    )
  }
}

function samePath(a: string, b: string): boolean {
  const [x, y] = [resolve(a), resolve(b)]
  return process.platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase()
}

function isInside(child: string, parent: string): boolean {
  const path = relative(parent, child)
  return path !== '' && !path.startsWith('..') && !isAbsolute(path)
}

async function isEmptyDirectory(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length === 0
  } catch {
    return false
  }
}

/**
 * Vrai si le dossier ne contient que ce que le launcher crée au démarrage
 * (marqueur et journaux) : il peut alors être traité comme vide.
 */
async function containsOnlyLauncherFiles(dir: string): Promise<boolean> {
  let entries
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true })
  } catch {
    return false
  }
  return entries.every((entry) => {
    const path = relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/')
    if (entry.isDirectory()) return path === 'game' || path === 'game/logs'
    return entry.isFile() && (path === MARKER || /^game\/logs\/launcher(\.old)?\.log$/.test(path))
  })
}

/**
 * Dossier réellement utilisé : le dossier choisi s'il est vide ou contient déjà une
 * installation, sinon un sous-dossier au nom du launcher. On ne mélange jamais nos
 * fichiers avec ceux d'un dossier existant, ni à la racine d'un disque.
 */
async function resolveTarget(picked: string): Promise<string> {
  const chosen = resolve(picked)
  // Nom court : le nom affiché contient « : », interdit dans un nom de dossier Windows.
  if (parse(chosen).root === chosen) return join(chosen, config.shortName)
  if (!(await pathExists(chosen))) return chosen
  if ((await isEmptyDirectory(chosen)) || (await pathExists(join(chosen, MARKER)))) return chosen
  return join(chosen, config.shortName)
}

/** Nombre de fichiers et taille totale d'un dossier. */
async function measureDirectory(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    files++
    bytes += (await stat(join(entry.parentPath, entry.name))).size
  }
  return { files, bytes }
}

/**
 * Déplace un dossier ; s'il change de disque, il est copié, la copie est vérifiée,
 * puis l'original est supprimé.
 */
async function moveDirectory(from: string, to: string): Promise<{ sourceRemoved: boolean }> {
  // `to` est vide (créé par le test d'écriture) : on le retire pour pouvoir renommer.
  await rmdir(to).catch(() => undefined)
  try {
    await rename(from, to)
    return { sourceRemoved: !(await pathExists(from)) }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (!['EXDEV', 'EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error
  }
  const discardCopy = (): Promise<void> => rm(to, { recursive: true, force: true }).catch(() => undefined)
  try {
    await cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
  } catch (error) {
    await discardCopy()
    throw new Error(`Le déplacement a échoué (${errorMessage(error)}). L'installation reste dans ${from}.`)
  }
  // On ne supprime l'original qu'une fois la copie vérifiée.
  const [source, copy] = await Promise.all([measureDirectory(from), measureDirectory(to)])
  if (source.files !== copy.files || source.bytes !== copy.bytes) {
    await discardCopy()
    throw new Error(
      `La copie est incomplète (${copy.files}/${source.files} fichiers). L'installation reste dans ${from}.`
    )
  }
  await rm(from, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  // Certains systèmes (virtualisation, antivirus…) laissent des fichiers malgré une suppression réussie.
  return { sourceRemoved: !(await pathExists(from)) }
}

/**
 * Change le dossier d'installation et y déplace l'installation actuelle.
 * `exact` : utiliser le dossier tel quel (retour au dossier par défaut).
 */
export async function changeInstallDirectory(
  picked: string,
  options: { exact?: boolean } = {}
): Promise<Omit<InstallDirectoryChange, 'info'>> {
  if (changing) throw new Error('Un déplacement est déjà en cours.')
  const from = getPaths().root
  const target = options.exact ? resolve(picked) : await resolveTarget(picked)
  if (samePath(target, from)) return { directory: from, moved: false, reusedExisting: false }
  if (isInside(target, from)) throw new Error("Ce dossier se trouve à l'intérieur de l'installation actuelle.")
  if (isInside(from, target)) throw new Error("L'installation actuelle se trouve déjà dans ce dossier.")

  // Un dossier qui ne contient que nos journaux (créé au démarrage du launcher) compte comme vide.
  const targetIsBlank = (await pathExists(target)) && (await containsOnlyLauncherFiles(target))
  const reusedExisting = !targetIsBlank && (await pathExists(join(target, MARKER)))
  if (!reusedExisting && !targetIsBlank && (await pathExists(target)) && !(await isEmptyDirectory(target))) {
    throw new Error(`Le dossier ${target} n'est pas vide.`)
  }
  try {
    await mkdir(target, { recursive: true })
    const probe = join(target, `.write-test-${process.pid}`)
    await writeFile(probe, '')
    await rm(probe)
  } catch (error) {
    throw new Error(`Impossible d'écrire dans ${target} (${errorMessage(error)}).`)
  }

  changing = true
  let root = from
  // Le journal est ouvert dans l'ancien dossier : il faut le fermer pour le déplacer.
  await closeLogger()
  try {
    if (targetIsBlank) await rm(target, { recursive: true, force: true })
    let moved = false
    let previousKept = await pathExists(from)
    if (previousKept && (await isEmptyDirectory(from))) {
      await rmdir(from).catch(() => undefined)
      previousKept = await pathExists(from)
    }
    // On rejoint une installation existante : l'ancien dossier ne contenait peut-être que nos journaux.
    if (reusedExisting && previousKept && (await containsOnlyLauncherFiles(from))) {
      await rm(from, { recursive: true, force: true }).catch(() => undefined)
      previousKept = await pathExists(from)
    }
    if (!reusedExisting && previousKept) {
      const { sourceRemoved } = await moveDirectory(from, target)
      moved = true
      previousKept = !sourceRemoved
    }
    await markInstallation(target)
    await setStoredInstallDirectory(samePath(target, defaultInstallDirectory()) ? undefined : target)
    current = createGamePaths(target)
    root = target
    return {
      directory: target,
      moved,
      reusedExisting,
      previousDirectory: previousKept ? from : undefined
    }
  } finally {
    changing = false
    initLogger(logsDirectory(createGamePaths(root)), { rotate: false })
    log.info(root === from ? `Dossier d'installation inchangé : ${from}` : `Dossier d'installation : ${root} (avant : ${from})`)
  }
}
