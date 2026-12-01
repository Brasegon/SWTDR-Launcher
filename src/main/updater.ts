import { app, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UpdateStatus } from '../shared/types'
import { errorMessage } from './core/fsutil'
import { log } from './logger'

/** Nouvelle vérification toutes les 4 heures, pour les launchers laissés ouverts. */
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

/**
 * Mises à jour automatiques du launcher (electron-updater).
 * La version publiée est décrite par `latest.yml` à l'URL `publish` d'electron-builder.yml ;
 * `LAUNCHER_UPDATE_URL` permet de tester un autre serveur.
 */
export class LauncherUpdater {
  private status: UpdateStatus
  private pendingCheck: Promise<void> | null = null

  constructor(
    private readonly options: {
      getWindow: () => BrowserWindow | null
      /** Faux si un jeu rattaché au launcher tourne (le redémarrage le fermerait). */
      canRestart: () => boolean
    }
  ) {
    const enabled = app.isPackaged || Boolean(process.env.LAUNCHER_UPDATE_URL)
    this.status = { state: enabled ? 'idle' : 'unsupported' }
  }

  getStatus(): UpdateStatus {
    return this.status
  }

  private setStatus(status: UpdateStatus): void {
    this.status = status
    this.options.getWindow()?.webContents.send('update:status-changed', status)
  }

  start(): void {
    if (this.status.state === 'unsupported') return
    const overrideUrl = process.env.LAUNCHER_UPDATE_URL
    if (overrideUrl) {
      // Serveur de test : configuration écrite à la volée, avec son propre cache.
      const configPath = join(app.getPath('temp'), 'launcher-update-test.yml')
      writeFileSync(configPath, `provider: generic\nurl: ${overrideUrl}\nupdaterCacheDirName: launcher-updater-test\n`)
      autoUpdater.updateConfigPath = configPath
      autoUpdater.forceDevUpdateConfig = !app.isPackaged
    }
    autoUpdater.logger = {
      info: (message: unknown) => log.info(`[mise à jour] ${String(message)}`),
      warn: (message: unknown) => log.warn(`[mise à jour] ${String(message)}`),
      error: (message: unknown) => log.error(`[mise à jour] ${String(message)}`),
      debug: () => undefined
    }
    autoUpdater.autoDownload = true
    autoUpdater.disableWebInstaller = true
    // Une mise à jour téléchargée s'installe aussi quand le joueur ferme le launcher.
    autoUpdater.autoInstallOnAppQuit = true

    autoUpdater.on('checking-for-update', () => this.setStatus({ state: 'checking' }))
    autoUpdater.on('update-not-available', () => this.setStatus({ state: 'idle', upToDate: true }))
    autoUpdater.on('update-available', (info) =>
      this.setStatus({ state: 'downloading', version: info.version, percent: 0 })
    )
    autoUpdater.on('download-progress', (progress) =>
      this.setStatus({ state: 'downloading', version: this.status.version, percent: Math.floor(progress.percent) })
    )
    autoUpdater.on('update-downloaded', (info) => {
      log.info(`Mise à jour ${info.version} téléchargée.`)
      this.setStatus({ state: 'ready', version: info.version })
    })
    autoUpdater.on('error', (error) =>
      this.setStatus({ state: 'error', version: this.status.version, error: errorMessage(error) })
    )

    void this.check()
    setInterval(() => void this.check(), CHECK_INTERVAL_MS).unref()
  }

  async check(): Promise<UpdateStatus> {
    const { state } = this.status
    if (state === 'unsupported' || state === 'downloading' || state === 'ready') return this.status
    // Les erreurs (vérification et téléchargement) sont signalées par l'événement « error ».
    this.pendingCheck ??= autoUpdater
      .checkForUpdates()
      .then((result) => {
        result?.downloadPromise?.catch(() => undefined)
      })
      .catch(() => undefined)
      .finally(() => {
        this.pendingCheck = null
      })
    await this.pendingCheck
    return this.status
  }

  install(): void {
    if (this.status.state !== 'ready') throw new Error("Aucune mise à jour n'est prête.")
    if (!this.options.canRestart()) throw new Error('Ferme le jeu avant de redémarrer le launcher.')
    log.info(`Installation de la mise à jour ${this.status.version}…`)
    // Installation silencieuse (installeur « oneClick »), puis relance du launcher.
    setImmediate(() => autoUpdater.quitAndInstall(true, true))
  }
}
