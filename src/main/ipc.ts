import {
  app,
  dialog,
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type OpenDialogOptions
} from 'electron'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type {
  ErrorCode,
  InstallDirectoryChange,
  IpcResult,
  LauncherInfo,
  ServerInfo,
  ServerStatus
} from '../shared/types'
import type { ServerManifest } from '../shared/manifest'
import { getAccount, loginOffline, loginWithMicrosoft, logout, offlineAllowed } from './accounts'
import { errorMessage, pathExists } from './core/fsutil'
import { loadManifest, readCachedManifest } from './core/launcherCore'
import type { GamePaths } from './core/paths'
import { chatToText, pingServer } from './core/serverPing'
import type { GameController } from './game'
import { changeInstallDirectory, defaultInstallDirectory, logsDirectory } from './installLocation'
import { log } from './logger'
import { getSettings, maxMemoryMb, totalMemoryMb, updateSettings } from './settings'
import type { LauncherUpdater } from './updater'

interface IpcDependencies {
  getWindow: () => BrowserWindow | null
  game: GameController
  updater: LauncherUpdater
  getPaths: () => GamePaths
  manifestUrl: string
  launcherName: string
  launcherShortName: string
}

function errorCode(error: unknown): ErrorCode | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'AUTH_REQUIRED' || code === 'LOGIN_CANCELLED' ? code : undefined
}

export function registerIpc(deps: IpcDependencies): void {
  /** Enregistre un handler ; les erreurs sont renvoyées sous forme de résultat. */
  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<IpcResult<unknown>> => {
      if (event.sender !== deps.getWindow()?.webContents) {
        return { ok: false, error: { message: 'Origine non autorisée.' } }
      }
      try {
        return { ok: true, data: await fn(...args) }
      } catch (error) {
        const code = errorCode(error)
        if (code !== 'LOGIN_CANCELLED') log.error(`[${channel}]`, error)
        return { ok: false, error: { message: errorMessage(error), code } }
      }
    })
  }

  let freshManifest: Promise<ServerManifest | null> | null = null
  /**
   * Manifest affiché sur l'accueil : téléchargé une fois par session (il met le cache à jour),
   * puis lu depuis le cache, que chaque lancement du jeu rafraîchit aussi.
   */
  const currentManifest = async (): Promise<ServerManifest | null> => {
    freshManifest ??= loadManifest(deps.manifestUrl, deps.getPaths()).catch((error) => {
      log.warn('Manifest indisponible :', errorMessage(error))
      freshManifest = null // nouvel essai au prochain appel
      return null
    })
    const fresh = await freshManifest
    return (await readCachedManifest(deps.getPaths())) ?? fresh
  }

  const launcherInfo = (): LauncherInfo => {
    const paths = deps.getPaths()
    return {
      name: deps.launcherName,
      shortName: deps.launcherShortName,
      version: app.getVersion(),
      isDev: !app.isPackaged,
      offlineAllowed: offlineAllowed(),
      totalMemoryMb: totalMemoryMb(),
      maxMemoryMb: maxMemoryMb(),
      installDirectory: paths.root,
      defaultInstallDirectory: defaultInstallDirectory(),
      gameDirectory: paths.gameDir
    }
  }

  handle('launcher:info', launcherInfo)

  handle('server:info', async (): Promise<ServerInfo | null> => {
    const manifest = await currentManifest()
    if (!manifest) return null
    const { server } = manifest
    return {
      name: manifest.name,
      minecraft: manifest.minecraft,
      neoforge: manifest.neoforge,
      address: server ? (server.port ? `${server.host}:${server.port}` : server.host) : undefined
    }
  })

  handle('server:status', async (): Promise<ServerStatus | null> => {
    const server = (await currentManifest())?.server
    if (!server) return null
    const address = server.port ? `${server.host}:${server.port}` : server.host
    try {
      const ping = await pingServer(server.host, server.port)
      return {
        online: true,
        address,
        playersOnline: ping.players?.online,
        playersMax: ping.players?.max,
        version: ping.version?.name,
        motd: chatToText(ping.description).trim() || undefined,
        latencyMs: ping.latencyMs
      }
    } catch {
      return { online: false, address }
    }
  })

  handle('account:get', () => getAccount())
  handle('account:login-microsoft', () => loginWithMicrosoft(deps.getWindow()))
  handle('account:login-offline', (name) => loginOffline(String(name ?? '')))
  handle('account:logout', () => logout())

  handle('settings:get', () => getSettings())
  handle('settings:update', (patch) => updateSettings(patch))

  const assertGameIdle = (): void => {
    if (deps.game.getState().state !== 'idle') {
      throw new Error("Ferme le jeu avant de changer le dossier d'installation.")
    }
  }

  handle('install-dir:choose', async (): Promise<InstallDirectoryChange | null> => {
    assertGameIdle()
    const current = deps.getPaths().root
    const options: OpenDialogOptions = {
      title: "Dossier d'installation",
      buttonLabel: 'Choisir ce dossier',
      defaultPath: (await pathExists(current)) ? dirname(current) : undefined,
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent']
    }
    const win = deps.getWindow()
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return null
    return { ...(await changeInstallDirectory(picked)), info: launcherInfo() }
  })

  handle('install-dir:reset', async (): Promise<InstallDirectoryChange> => {
    assertGameIdle()
    const change = await changeInstallDirectory(defaultInstallDirectory(), { exact: true })
    return { ...change, info: launcherInfo() }
  })

  handle('game:play', (options) => {
    const repair = Boolean((options as { repair?: unknown } | undefined)?.repair)
    return deps.game.play({ repair })
  })
  handle('game:get-state', () => deps.game.getState())

  handle('update:get-status', () => deps.updater.getStatus())
  handle('update:check', () => deps.updater.check())
  handle('update:install', () => deps.updater.install())

  const openFolder = async (folder: string): Promise<void> => {
    await mkdir(folder, { recursive: true })
    const failure = await shell.openPath(folder)
    if (failure) throw new Error(failure)
  }
  handle('shell:open-game-dir', () => openFolder(deps.getPaths().gameDir))
  handle('shell:open-logs', () => openFolder(logsDirectory(deps.getPaths())))

  ipcMain.on('window:minimize', (event) => {
    const win = deps.getWindow()
    if (win && event.sender === win.webContents) win.minimize()
  })
  ipcMain.on('window:close', (event) => {
    const win = deps.getWindow()
    if (win && event.sender === win.webContents) win.close()
  })
}
