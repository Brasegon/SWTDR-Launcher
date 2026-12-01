import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type {
  AfterLaunchAction,
  InstallDirectoryChange,
  LauncherInfo,
  LauncherSettings
} from '../../../shared/types'
import { errorText, launcher } from '../api'
import { formatMemory } from '../format'
import { useUpdateStatus } from '../useUpdateStatus'
import { IconClose, IconFolder, IconLogout, IconLogs, IconWrench } from './Icons'

interface Props {
  info: LauncherInfo
  busy: boolean
  onInfoChange: (info: LauncherInfo) => void
  onClose: () => void
  onRepair: () => void
  onLogout: () => void
}

const AFTER_LAUNCH_OPTIONS: Array<{ value: AfterLaunchAction; label: string }> = [
  { value: 'hide', label: 'Masquer le launcher' },
  { value: 'keep', label: 'Laisser ouvert' },
  { value: 'close', label: 'Fermer le launcher' }
]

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
      text = 'Mises à jour automatiques inactives en développement'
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
      {text}
      {text && action ? ' · ' : ''}
      {action}
    </span>
  )
}

export function SettingsDialog({ info, busy, onInfoChange, onClose, onRepair, onLogout }: Props) {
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

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="dialog-header">
          <h2 id="settings-title">Paramètres</h2>
          <button
            type="button"
            className="icon-button icon-button-ghost"
            aria-label="Fermer"
            disabled={moving}
            onClick={close}
          >
            <IconClose />
          </button>
        </header>

        {!settings ? (
          <div className="dialog-loading">
            <span className="spinner" />
          </div>
        ) : (
          <div className="dialog-body">
            <section className="setting">
              <div className="setting-head">
                <label className="setting-label" htmlFor="memory">
                  Mémoire allouée
                </label>
                <span className="setting-value">{formatMemory(settings.memoryMb)}</span>
              </div>
              <input
                id="memory"
                type="range"
                className="range"
                min={1024}
                max={info.maxMemoryMb}
                step={512}
                value={settings.memoryMb}
                style={
                  {
                    '--fill': `${((settings.memoryMb - 1024) / Math.max(1, info.maxMemoryMb - 1024)) * 100}%`
                  } as CSSProperties
                }
                onChange={(e) => changeMemory(Number(e.target.value))}
              />
              <p className="field-hint">
                4 à 8 Go conviennent à la plupart des modpacks. Ta machine dispose de{' '}
                {formatMemory(Math.ceil(info.totalMemoryMb / 1024) * 1024)}.
              </p>
            </section>

            <section className="setting">
              <span className="setting-label">Au lancement du jeu</span>
              <div className="segmented" role="radiogroup" aria-label="Au lancement du jeu">
                {AFTER_LAUNCH_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={settings.afterLaunch === option.value}
                    className={settings.afterLaunch === option.value ? 'segment segment-active' : 'segment'}
                    onClick={() => void save({ afterLaunch: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </section>

            <section className="setting">
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.autoConnect}
                  onChange={(e) => void save({ autoConnect: e.target.checked })}
                />
                <span className="toggle-track" aria-hidden="true" />
                <span>
                  <span className="setting-label">Rejoindre directement le serveur</span>
                  <span className="field-hint">Le jeu se connecte au serveur dès son démarrage.</span>
                </span>
              </label>
            </section>

            <section className="setting">
              <span className="setting-label">Dossier d'installation</span>
              <div className="path-row">
                <span className="path-value" title={info.installDirectory}>
                  {info.installDirectory}
                </span>
                <button
                  type="button"
                  className="button button-ghost button-compact"
                  title="Ouvrir le dossier du jeu (mods, captures d'écran, resource packs…)"
                  onClick={() => void run(launcher.openGameDirectory)}
                >
                  <IconFolder /> Ouvrir
                </button>
                {customDirectory && (
                  <button
                    type="button"
                    className="button button-ghost button-compact"
                    disabled={busy || moving}
                    title={info.defaultInstallDirectory}
                    onClick={() => void changeDirectory(true)}
                  >
                    Par défaut
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary button-compact"
                  disabled={busy || moving}
                  title={busy ? "Ferme le jeu avant de changer de dossier" : undefined}
                  onClick={() => void changeDirectory(false)}
                >
                  {moving ? (
                    <>
                      <span className="spinner spinner-dark" /> Déplacement…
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
                <p className="field-hint">
                  Java, Minecraft et les fichiers du serveur. En changeant de dossier, l'installation y est
                  déplacée.
                </p>
              )}
            </section>

            <section className="setting">
              <label className="setting-label" htmlFor="jvm-args">
                Arguments Java avancés
              </label>
              <input
                id="jvm-args"
                className="input input-mono"
                value={jvmArgs}
                placeholder="ex. -XX:+UseZGC"
                spellCheck={false}
                onChange={(e) => setJvmArgs(e.target.value)}
                onBlur={() => jvmArgs !== settings.jvmArgs && void save({ jvmArgs })}
              />
            </section>

            <section className="setting setting-actions">
              <button type="button" className="button button-ghost" onClick={() => void run(launcher.openLogsDirectory)}>
                <IconLogs /> Logs
              </button>
              <button
                type="button"
                className="button button-ghost"
                disabled={busy || moving}
                title="Vérifie chaque fichier et retélécharge ceux qui sont abîmés"
                onClick={onRepair}
              >
                <IconWrench /> Réparer l'installation
              </button>
              <button
                type="button"
                className="button button-ghost button-danger"
                disabled={moving}
                onClick={onLogout}
              >
                <IconLogout /> Se déconnecter
              </button>
            </section>

            {error && (
              <p className="alert alert-error" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        <footer className="dialog-footer">
          <span>
            {info.name} Launcher v{info.version}
            {info.isDev ? ' · développement' : ''}
          </span>
          <UpdateFooter />
        </footer>
      </div>
    </div>
  )
}
