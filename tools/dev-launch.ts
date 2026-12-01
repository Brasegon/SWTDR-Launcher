/**
 * Outil de développement : installe et lance le jeu sans l'interface Electron,
 * avec un compte hors-ligne. Pratique pour déboguer l'installation.
 *
 *   npm run dev:launch -- [pseudo] [--repair] [--no-launch]
 *
 * LAUNCHER_MANIFEST_URL permet de pointer vers un autre manifest
 * (ex. http://localhost:8080/manifest.json avec `npm run serve:distribution`).
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import config from '../launcher.config.json'
import { isValidPlayerName, offlineUuid } from '../src/main/auth/offline'
import { launchPreparedGame, prepareGame } from '../src/main/core/launcherCore'
import { createGamePaths } from '../src/main/core/paths'
import type { ProgressEvent } from '../src/shared/types'

/** Même dossier que `app.getPath('appData')` d'Electron. */
function appDataDir(): string {
  if (process.platform === 'win32') return process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support')
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
}

function formatProgress(event: ProgressEvent): string {
  const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} Mo`
  let detail = ''
  if (event.total) {
    const current = event.current ?? 0
    detail =
      event.unit === 'bytes' ? ` — ${mb(current)} / ${mb(event.total)}` : ` — ${current}/${event.total}`
  }
  return `[${event.step}/${event.totalSteps}] ${event.label}${detail}`
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const flags = new Set(args.filter((arg) => arg.startsWith('--')))
  const name = args.find((arg) => !arg.startsWith('--')) ?? 'Dev'
  if (!isValidPlayerName(name)) throw new Error(`Pseudo invalide : ${name}`)

  // LAUNCHER_INSTALL_DIR : dossier d'installation personnalisé (comme dans les paramètres du launcher).
  const paths = createGamePaths(process.env.LAUNCHER_INSTALL_DIR || join(appDataDir(), config.gameDirectoryName))
  const manifestUrl = process.env.LAUNCHER_MANIFEST_URL || config.manifestUrl
  console.log(`Dossier : ${paths.root}\nManifest : ${manifestUrl}`)

  let lastKey = ''
  let lastDecile = -1
  const started = Date.now()
  const prepared = await prepareGame({
    manifestUrl,
    paths,
    verify: flags.has('--repair'),
    onProgress: (event) => {
      const key = `${event.step}|${event.label}`
      const decile = event.total ? Math.floor(((event.current ?? 0) / event.total) * 10) : -1
      if (key === lastKey && decile === lastDecile) return
      lastKey = key
      lastDecile = decile
      console.log(formatProgress(event))
    },
    log: (line) => console.log(`  ${line}`)
  })
  console.log(`Prêt en ${((Date.now() - started) / 1000).toFixed(1)} s.`)
  if (flags.has('--no-launch')) return

  const child = await launchPreparedGame(prepared, {
    paths,
    account: { name, uuid: offlineUuid(name), accessToken: '0', userType: 'legacy' },
    memoryMb: Number(process.env.LAUNCHER_MEMORY_MB ?? 4096),
    jvmArgs: '',
    autoConnect: false,
    detached: false,
    launcherName: `${config.shortName} Launcher`,
    launcherVersion: 'dev',
    log: (line) => console.log(line)
  })
  child.stdout?.pipe(process.stdout)
  child.stderr?.pipe(process.stderr)
  child.on('exit', (code) => {
    console.log(`Jeu arrêté (code ${code}).`)
    process.exit(code ?? 0)
  })
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
