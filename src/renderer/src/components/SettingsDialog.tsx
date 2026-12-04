import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type {
  AccountInfo,
  AfterLaunchAction,
  InstallDirectoryChange,
  LauncherInfo,
  LauncherSettings,
  ServerInfo
} from '../../../shared/types'
import { errorText, launcher } from '../api'
import { formatMemory } from '../format'
import { useUpdateStatus } from '../useUpdateStatus'
import { IconClose, IconFolder, IconLogout, IconLogs, IconWrench } from './Icons'

interface Props {
  info: LauncherInfo
  account: AccountInfo
  /** Versions et adresse du serveur, si le manifest est connu. */
  server: ServerInfo | null
  busy: boolean
  onInfoChange: (info: LauncherInfo) => void
  onClose: () => void
  onRepair: () => void
  onLogout: () => void
}

const AFTER_LAUNCH_OPTIONS: Array<{ value: AfterLaunchAction; label: string }> = [
  { value: 'hide', label: 'Masquer le launcher' },
  { value: 'keep', label: 'Le laisser ouvert' },
  { value: 'close', label: 'Fermer le launcher' }
]

const MIN_MEMORY_MB = 1024
const MEMORY_STEP_MB = 512

function describeChange(change: InstallDirectoryChange, previous: string): string {
  if (change.directory === previous) return "Le dossier d'installation n'a pas changé."
  if (change.reusedExisting) {
    return `Installation existante utilisée : ${change.directory}.${
      change.previousDirectory ? ` L'ancien dossier est conservé : ${change.previousDirectory}.` : ''
    }`
  }
  if (change.moved) {
    return change.previousDirectory
      ? `Installation copiée dans ${change.directory}, mais l'ancien dossier n'a pas pu être entièrement supprimé : ${change.previousDirectory}.`
      : `Installation déplacée dans ${change.directory}.`
  }
  return `Le jeu sera installé dans ${change.directory}.`
}

/** État des mises à jour du launcher, en pied de la fenêtre des paramètres. */
function UpdateFooter() {
  const status = useUpdateStatus()
  const [working, setWorking] = useState(false)
  if (!status) return null

  const run = async (action: () => Promise<unknown>) => {
    setWorking(true)
    try {
      await action()
    } catch {
      // L'état « error » est remonté par le processus principal.
    } finally {
      setWorking(false)
    }
  }
  const link = (label: string, action: () => Promise<unknown>): ReactNode => (
    <button type="button" className="link-button" disabled={working} onClick={() => void run(action)}>
      {label}
    </button>
  )

  let text: string
  let action: ReactNode = null
  switch (status.state) {
    case 'unsupported':
      text = 'Mises à jour inactives en développement'
      break
    case 'checking':
      text = 'Recherche de mises à jour…'
      break
    case 'downloading':
      text = `Téléchargement de la v${status.version}${status.percent ? ` (${status.percent} %)` : '…'}`
      break
    case 'ready':
      text = `v${status.version} prête`
      action = link('Redémarrer', launcher.installUpdate)
      break
    case 'error':
      text = 'Mises à jour indisponibles'
      action = link('Réessayer', launcher.checkForUpdates)
      break
    default:
      text = status.upToDate ? 'Launcher à jour' : ''
      action = link('Rechercher une mise à jour', launcher.checkForUpdates)
  }
  return (
    <span className="update-footer" title={status.error}>
      {text && <span>{text}</span>}
      {action}
    </span>
  )
}

export function SettingsDialog({
  info,
  account,
  server,
  busy,
  onInfoChange,
  onClose,
  onRepair,
  onLogout
}: Props) {
  const [settings, setSettings] = useState<LauncherSettings | null>(null)
  const [jvmArgs, setJvmArgs] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const memoryTimer = useRef<number | undefined>(undefined)
  const customDirectory = info.installDirectory !== info.defaultInstallDirectory

  useEffect(() => {
    launcher
      .getSettings()
      .then((loaded) => {
        setSettings(loaded)
        setJvmArgs(loaded.jvmArgs)
      })
      .catch((e) => setError(errorText(e)))
  }, [])

  // Pas de fermeture pendant un déplacement : son résultat doit rester visible.
  const close = () => {
    if (!moving) onClose()
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !moving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, moving])

  useEffect(() => () => window.clearTimeout(memoryTimer.current), [])

  async function save(patch: Partial<LauncherSettings>) {
    setSettings((current) => (current ? { ...current, ...patch } : current))
    try {
      setSettings(await launcher.updateSettings(patch))
    } catch (e) {
      setError(errorText(e))
    }
  }

  function changeMemory(memoryMb: number) {
    setSettings((current) => (current ? { ...current, memoryMb } : current))
    window.clearTimeout(memoryTimer.current)
    memoryTimer.current = window.setTimeout(() => void save({ memoryMb }), 300)
  }

  async function changeDirectory(reset: boolean) {
    setError(null)
    setNotice(null)
    setMoving(true)
    try {
      const change = reset ? await launcher.resetInstallDirectory() : await launcher.chooseInstallDirectory()
      if (change) {
        onInfoChange(change.info)
        setNotice(describeChange(change, info.installDirectory))
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setMoving(false)
    }
  }

  async function run(action: () => Promise<void>) {
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const memorySpan = Math.max(1, info.maxMemoryMb - MIN_MEMORY_MB)

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="dialog-header">
          <h2 id="settings-title">Paramètres</h2>
          <button type="button" className="icon-button" aria-label="Fermer" disabled={moving} onClick={close}>
            <IconClose />
          </button>
        </header>

        {!settings ? (
          <div className="dialog-loading">
            <span className="spinner spinner-large" />
          </div>
        ) : (
          <div className="dialog-body">
            <section className="setting">
              <label className="setting-label" htmlFor="memory">
                Mémoire allouée
              </label>
              <div className="setting-control">
                <div className="range-row">
                  <input
                    id="memory"
                    type="range"
                    className="range"
                    min={MIN_MEMORY_MB}
                    max={info.maxMemoryMb}
                    step={MEMORY_STEP_MB}
                    value={settings.memoryMb}
                    style={{ '--ratio': (settings.memoryMb - MIN_MEMORY_MB) / memorySpan } as CSSProperties}
                    onChange={(e) => changeMemory(Number(e.target.value))}
                  />
                  <output className="range-value" htmlFor="memory">
                    {formatMemory(settings.memoryMb)}
                  </output>
                </div>
                <p className="hint">
                  4 à 8 Go conviennent en général. Ta machine a{' '}
                  {formatMemory(Math.ceil(info.totalMemoryMb / 1024) * 1024)}.
                </p>
              </div>
            </section>

            <section className="setting">
              <span className="setting-label" id="after-launch-label">
                Au lancement du jeu
              </span>
              <div className="setting-control segmented" role="radiogroup" aria-labelledby="after-launch-label">
                {AFTER_LAUNCH_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={settings.afterLaunch === option.value}
                    className={settings.afterLaunch === option.value ? 'button button-selected' : 'button'}
                    onClick={() => void save({ afterLaunch: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </section>

            <section className="setting">
              <span className="setting-label" id="auto-connect-label">
                Connexion automatique
              </span>
              <label className="setting-control toggle">
                <input
                  type="checkbox"
                  aria-labelledby="auto-connect-label"
                  checked={settings.autoConnect}
                  onChange={(e) => void save({ autoConnect: e.target.checked })}
                />
                <span className="toggle-track" aria-hidden="true" />
                <span className="hint">Le jeu rejoint le serveur dès son démarrage.</span>
              </label>
            </section>

            <section className="setting">
              <span className="setting-label">Dossier d'installation</span>
              <div className="setting-control">
                <div className="path-row">
                  <span className="path-value" title={info.installDirectory}>
                    {info.installDirectory}
                  </span>
                  <button
                    type="button"
                    className="button"
                    title="Ouvrir le dossier du jeu (mods, captures d'écran, resource packs…)"
                    onClick={() => void run(launcher.openGameDirectory)}
                  >
                    <IconFolder /> Ouvrir
                  </button>
                  {customDirectory && (
                    <button
                      type="button"
                      className="button"
                      disabled={busy || moving}
                      title={info.defaultInstallDirectory}
                      onClick={() => void changeDirectory(true)}
                    >
                      Par défaut
                    </button>
                  )}
                  <button
                    type="button"
                    className="button"
                    disabled={busy || moving}
                    title={busy ? 'Ferme le jeu avant de changer de dossier' : undefined}
                    onClick={() => void changeDirectory(false)}
                  >
                    {moving ? (
                      <>
                        <span className="spinner" /> Déplacement…
                      </>
                    ) : (
                      'Changer…'
                    )}
                  </button>
                </div>
                {notice ? (
                  <p className="notice" role="status">
                    {notice}
                  </p>
                ) : (
                  <p className="hint">
                    Java, Minecraft et les fichiers du serveur, déplacés si tu changes de dossier.
                  </p>
                )}
              </div>
            </section>

            <section className="setting">
              <label className="setting-label" htmlFor="jvm-args">
                Arguments Java avancés
              </label>
              <div className="setting-control">
                <input
                  id="jvm-args"
                  className="input input-code"
                  value={jvmArgs}
                  placeholder="ex. -XX:+UseZGC"
                  spellCheck={false}
                  onChange={(e) => setJvmArgs(e.target.value)}
                  onBlur={() => jvmArgs !== settings.jvmArgs && void save({ jvmArgs })}
                />
              </div>
            </section>

            <section className="setting">
              <span className="setting-label">Dépannage</span>
              <div className="setting-control button-row">
                <button type="button" className="button" onClick={() => void run(launcher.openLogsDirectory)}>
                  <IconLogs /> Ouvrir les logs
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={busy || moving}
                  title="Vérifie chaque fichier et retélécharge ceux qui sont abîmés"
                  onClick={onRepair}
                >
                  <IconWrench /> Réparer l'installation
                </button>
              </div>
            </section>

            <section className="setting">
              <span className="setting-label">Compte</span>
              <div className="setting-control account-row">
                <span className="account-summary">
                  <strong>{account.name}</strong>
                  {account.type === 'microsoft' ? 'Compte Microsoft' : 'Hors-ligne (développement)'}
                </span>
                <button type="button" className="button button-danger" disabled={moving} onClick={onLogout}>
                  <IconLogout /> Se déconnecter
                </button>
              </div>
            </section>

            {server && (
              <section className="setting">
                <span className="setting-label">Serveur</span>
                <p className="setting-control setting-text">
                  Minecraft {server.minecraft}, NeoForge {server.neoforge}
                  {server.address && `, ${server.address}`}
                </p>
              </section>
            )}

            {error && (
              <p className="alert" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        <footer className="dialog-footer">
          <span>
            {info.shortName} Launcher v{info.version}
            {info.isDev ? ' (développement)' : ''}
          </span>
          <UpdateFooter />
        </footer>
      </div>
    </div>
  )
}
