import { app, type BrowserWindow } from 'electron'
import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { GameStateEvent, ProgressEvent } from '../shared/types'
import { getLaunchAccount } from './accounts'
import { errorMessage } from './core/fsutil'
import { launchPreparedGame, prepareGame } from './core/launcherCore'
import type { GamePaths } from './core/paths'
import { ensureInstallRoot, isChangingInstallDirectory } from './installLocation'
import { log } from './logger'
import { getSettings } from './settings'

/** Limite l'envoi des événements de progression à l'interface (~10 par seconde). */
function throttleProgress(send: (event: ProgressEvent) => void, intervalMs = 100) {
  let lastSent = 0
  let lastKey = ''
  let pending: ProgressEvent | null = null
  let timer: NodeJS.Timeout | null = null
  return (event: ProgressEvent): void => {
    const key = `${event.step}|${event.label}`
    const now = Date.now()
    if (key !== lastKey || now - lastSent >= intervalMs) {
      if (timer) clearTimeout(timer)
      timer = null
      pending = null
      lastKey = key
      lastSent = now
      send(event)
      return
    }
    pending = event
    timer ??= setTimeout(() => {
      timer = null
      if (pending) {
        lastSent = Date.now()
        send(pending)
        pending = null
      }
    }, intervalMs)
  }
}

export class GameController {
  private state: GameStateEvent = { state: 'idle' }
  private child: ChildProcess | null = null
  /** Le jeu est-il lié au launcher (il s'arrêterait si le launcher se fermait) ? */
  private attached = false
  /** La fenêtre a été fermée pendant la partie : quitter quand le jeu s'arrête. */
  private quitWhenGameExits = false

  constructor(
    private readonly options: {
      getWindow: () => BrowserWindow | null
      /** Chemins actuels (le dossier d'installation peut changer). */
      getPaths: () => GamePaths
      manifestUrl: string
      launcherName: string
    }
  ) {}

  getState(): GameStateEvent {
    return this.state
  }

  /** Vrai si le jeu tourne dans un processus rattaché au launcher. */
  hasAttachedGame(): boolean {
    return this.child !== null && this.attached
  }

  quitAfterGame(): void {
    this.quitWhenGameExits = true
  }

  private setState(state: GameStateEvent): void {
    this.state = state
    this.options.getWindow()?.webContents.send('game:state-changed', state)
  }

  private showWindow(): void {
    const win = this.options.getWindow()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  async play(options: { repair?: boolean } = {}): Promise<void> {
    if (this.state.state !== 'idle') throw new Error('Le jeu est déjà lancé.')
    if (isChangingInstallDirectory()) throw new Error("Le déplacement de l'installation n'est pas terminé.")
    this.setState({ state: 'preparing' })
    const sendProgress = throttleProgress((event) =>
      this.options.getWindow()?.webContents.send('game:progress', event)
    )

    try {
      const paths = this.options.getPaths()
      const account = await getLaunchAccount()
      const settings = await getSettings()
      await ensureInstallRoot(paths)
      log.info(options.repair ? 'Réparation et lancement du jeu…' : 'Préparation du jeu…')
      const prepared = await prepareGame({
        manifestUrl: this.options.manifestUrl,
        paths,
        verify: options.repair,
        onProgress: sendProgress,
        log: (line) => log.info(line)
      })
      sendProgress({ step: 5, totalSteps: 5, label: 'Lancement du jeu…' })
      const child = await launchPreparedGame(prepared, {
        paths,
        account,
        memoryMb: settings.memoryMb,
        jvmArgs: settings.jvmArgs,
        autoConnect: settings.autoConnect,
        detached: settings.afterLaunch === 'close',
        launcherName: `${this.options.launcherName} Launcher`,
        launcherVersion: app.getVersion(),
        log: (line) => log.info(line)
      })
      this.watch(child, settings.afterLaunch)
    } catch (error) {
      log.error('Échec du lancement :', error)
      this.setState({ state: 'idle' })
      throw error
    }
  }

  private watch(child: ChildProcess, afterLaunch: 'hide' | 'keep' | 'close'): void {
    this.child = child
    this.attached = afterLaunch !== 'close'
    this.setState({ state: 'running' })
    const output: string[] = []
    const collect = (line: string): void => {
      output.push(line)
      if (output.length > 200) output.shift()
    }
    if (child.stdout) createInterface({ input: child.stdout }).on('line', collect)
    if (child.stderr) createInterface({ input: child.stderr }).on('line', collect)

    child.once('error', (error) => {
      this.child = null
      log.error('Impossible de démarrer Java :', error)
      this.setState({ state: 'idle', error: `Impossible de démarrer Java : ${errorMessage(error)}` })
      this.showWindow()
    })

    child.once('exit', (rawCode, signal) => {
      this.child = null
      // Sous Windows, les codes négatifs arrivent en non signé (-1 → 4294967295).
      const code = rawCode !== null && rawCode > 0x7fffffff ? rawCode - 0x100000000 : rawCode
      const crashed = code !== 0 && signal === null
      log.info(`Jeu arrêté (code ${code ?? signal}).`)
      if (crashed && output.length) log.error(`Dernières lignes du jeu :\n${output.slice(-60).join('\n')}`)
      this.setState({
        state: 'idle',
        exitCode: code,
        error: crashed ? `Le jeu s'est arrêté de façon inattendue (code ${code}).` : undefined
      })
      if (this.quitWhenGameExits) app.quit()
      else this.showWindow()
    })

    // On attend quelques secondes : un plantage immédiat (Java, mémoire…) reste visible.
    if (afterLaunch === 'hide') {
      setTimeout(() => {
        if (this.child === child) this.options.getWindow()?.hide()
      }, 4000)
    } else if (afterLaunch === 'close') {
      child.unref()
      setTimeout(() => {
        if (this.child === child) app.quit()
      }, 8000)
    }
  }
}
