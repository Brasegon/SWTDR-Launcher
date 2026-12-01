import { useCallback, useEffect, useState } from 'react'
import type {
  AccountInfo,
  GameStateEvent,
  LauncherInfo,
  ProgressEvent,
  ServerInfo,
  ServerStatus
} from '../../../shared/types'
import { errorCodeOf, errorText, launcher } from '../api'
import { IconPlay, IconSettings } from './Icons'
import { ProgressPanel } from './ProgressPanel'
import { ServerStatusBadge } from './ServerStatusBadge'
import { ServerTitle } from './ServerTitle'
import { SettingsDialog } from './SettingsDialog'

interface Props {
  info: LauncherInfo
  account: AccountInfo
  onInfoChange: (info: LauncherInfo) => void
  onLogout: () => void
  onSessionExpired: (message: string) => void
}

function Avatar({ account }: { account: AccountInfo }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return <span className="avatar avatar-fallback">{account.name.slice(0, 1).toUpperCase()}</span>
  }
  return (
    <img
      className="avatar"
      src={`https://mc-heads.net/avatar/${account.uuid}/64`}
      alt=""
      onError={() => setFailed(true)}
    />
  )
}

export function HomeView({ info, account, onInfoChange, onLogout, onSessionExpired }: Props) {
  const [server, setServer] = useState<ServerInfo | null>(null)
  const [status, setStatus] = useState<ServerStatus | null | undefined>(undefined)
  const [game, setGame] = useState<GameStateEvent>({ state: 'idle' })
  const [progress, setProgress] = useState<ProgressEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const refreshServer = useCallback(() => {
    launcher
      .getServerInfo()
      .then(setServer)
      .catch(() => setServer(null))
  }, [])

  useEffect(() => {
    refreshServer()
    launcher
      .getGameState()
      .then(setGame)
      .catch(() => undefined)
    const offProgress = launcher.onProgress(setProgress)
    const offState = launcher.onGameState((event) => {
      setGame(event)
      if (event.state !== 'preparing') setProgress(null)
      if (event.state === 'running') refreshServer()
      if (event.error) setError(event.error)
    })
    return () => {
      offProgress()
      offState()
    }
  }, [refreshServer])

  useEffect(() => {
    let active = true
    const refresh = () =>
      launcher
        .getServerStatus()
        .then((next) => active && setStatus(next))
        .catch(() => active && setStatus(null))
    void refresh()
    const timer = window.setInterval(refresh, 30_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [server?.address])

  async function play(repair = false) {
    setError(null)
    setProgress(null)
    try {
      await launcher.play({ repair })
    } catch (e) {
      if (errorCodeOf(e) === 'AUTH_REQUIRED') onSessionExpired(errorText(e))
      else setError(errorText(e))
    }
  }

  async function logout() {
    setSettingsOpen(false)
    await launcher.logout()
    onLogout()
  }

  const busy = game.state !== 'idle'

  return (
    <div className="home">
      <section className="hero">
        <p className="eyebrow">Serveur Minecraft</p>
        <ServerTitle className="hero-title" name={server?.name ?? info.name} />
        <ServerStatusBadge status={status} />
        {status?.motd && <p className="hero-motd">{status.motd}</p>}
        <div className="tags">
          <span className="tag">Minecraft {server?.minecraft ?? '—'}</span>
          <span className="tag">NeoForge {server?.neoforge ?? '—'}</span>
          {server?.address && <span className="tag tag-muted">{server.address}</span>}
        </div>
      </section>

      <footer className="dock">
        <div className="account">
          <Avatar account={account} />
          <div className="account-text">
            <span className="account-name">{account.name}</span>
            <span className="account-type">
              {account.type === 'microsoft' ? 'Compte Microsoft' : 'Hors-ligne (dev)'}
            </span>
          </div>
        </div>

        <div className="dock-center">
          {game.state === 'preparing' ? (
            <ProgressPanel progress={progress} />
          ) : game.state === 'running' ? (
            <p className="dock-message">Le jeu est lancé. Bon jeu !</p>
          ) : error ? (
            <div className="alert alert-error dock-alert" role="alert">
              <span>{error}</span>
              <button type="button" className="link-button" onClick={() => void launcher.openLogsDirectory()}>
                Ouvrir les logs
              </button>
            </div>
          ) : (
            <p className="dock-message">
              Les mods et la configuration du serveur sont synchronisés automatiquement à chaque lancement.
            </p>
          )}
        </div>

        <button
          type="button"
          className="icon-button"
          aria-label="Paramètres"
          title="Paramètres"
          onClick={() => setSettingsOpen(true)}
        >
          <IconSettings />
        </button>
        {/* Le halo est porté par le conteneur : la découpe biseautée du bouton le rognerait. */}
        <div className="play-glow">
          <button type="button" className="play-button" disabled={busy} onClick={() => void play()}>
            {game.state === 'preparing' ? (
              <>
                <span className="spinner spinner-dark" /> Préparation
              </>
            ) : game.state === 'running' ? (
              'En jeu'
            ) : (
              <>
                <IconPlay /> Jouer
              </>
            )}
          </button>
        </div>
      </footer>

      {settingsOpen && (
        <SettingsDialog
          info={info}
          busy={busy}
          onInfoChange={onInfoChange}
          onClose={() => setSettingsOpen(false)}
          onRepair={() => {
            setSettingsOpen(false)
            void play(true)
          }}
          onLogout={() => void logout()}
        />
      )}
    </div>
  )
}
