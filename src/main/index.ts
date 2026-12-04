import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
// Les mêmes fichiers que ceux de l'installeur (voir tools/prepare-icon.py).
import iconIco from '../../build/icon.ico?asset'
import iconPng from '../../build/icon.png?asset'
import config from '../../launcher.config.json'
import { GameController } from './game'
import { getPaths, initInstallLocation, logsDirectory } from './installLocation'
import { registerIpc } from './ipc'
import { initLogger, log } from './logger'
import { LauncherUpdater } from './updater'

/** `LAUNCHER_MANIFEST_URL` permet de tester un autre manifest sans modifier la config. */
const manifestUrl = process.env.LAUNCHER_MANIFEST_URL || config.manifestUrl

/** `LAUNCHER_USER_DATA_DIR` isole le compte et les réglages (tests, profils séparés). */
if (process.env.LAUNCHER_USER_DATA_DIR) app.setPath('userData', process.env.LAUNCHER_USER_DATA_DIR)

let mainWindow: BrowserWindow | null = null

const game = new GameController({
  getWindow: () => mainWindow,
  getPaths,
  manifestUrl,
  // Nom court : transmis au jeu comme nom du launcher.
  launcherName: config.shortName
})

const updater = new LauncherUpdater({
  getWindow: () => mainWindow,
  canRestart: () => game.getState().state === 'idle'
})

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1040,
    height: 680,
    minWidth: 880,
    minHeight: 560,
    show: false,
    frame: false,
    title: `${config.shortName} Launcher`,
    // En développement et sous Linux, la fenêtre n'hérite pas de l'icône de l'exécutable.
    icon: process.platform === 'win32' ? iconIco : iconPng,
    backgroundColor: '#000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  mainWindow = win

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  // Fermer la fenêtre pendant une partie tuerait le jeu : on la masque jusqu'à la fin.
  win.on('close', (event) => {
    if (game.hasAttachedGame()) {
      event.preventDefault()
      win.hide()
      game.quitAfterGame()
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (details) => {
    if (details.url !== win.webContents.getURL()) details.preventDefault()
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  void app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.swtdr.launcher')
    const paths = await initInstallLocation()
    initLogger(logsDirectory(paths))
    log.info(`${config.shortName} Launcher ${app.getVersion()} — manifest : ${manifestUrl}`)
    log.info(`Dossier d'installation : ${paths.root}`)
    registerIpc({
      getWindow: () => mainWindow,
      game,
      updater,
      getPaths,
      manifestUrl,
      launcherName: config.name,
      launcherShortName: config.shortName
    })
    createWindow()
    updater.start()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => app.quit())
}
