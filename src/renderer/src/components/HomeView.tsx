import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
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
import { SettingsDialog } from './SettingsDialog'
import { TITLEBAR_TOOLS_ID } from './TitleBar'

interface Props {
  info: LauncherInfo
  account: AccountInfo
  onInfoChange: (info: LauncherInfo) => void
  /** Prévient la scène que le jeu se prépare (saut en hyperespace). */
  onPreparingChange: (preparing: boolean) => void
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

/** État du serveur, en une ligne. `undefined` : recherche en cours ; `null` : aucun serveur configuré. */
function ServerLine({ status }: { status: ServerStatus | null | undefined }) {
  if (status === null) return <p className="action-line" />
  if (status === undefined) {
    return (
      <p className="action-line">
        <span className="status-dot" /> Recherche du serveur…
      </p>
    )
  }
  if (!status.online) {
    return (
      <p className="action-line status-offline">
        <span className="status-dot" /> Serveur hors ligne
      </p>
    )
  }
  const players = status.playersOnline ?? 0
  return (
    <p className="action-line status-online">
      <span className="status-dot" />
      {players === 0 ? 'Serveur en ligne' : `${players} joueur${players > 1 ? 's' : ''} en ligne`}
    </p>
  )
}

/** Accueil : « Jouer » et l'état du serveur, ou la progression pendant que le jeu se prépare. */
export function HomeView({ info, account, onInfoChange, onPreparingChange, onLogout, onSessionExpired }: Props) {
  const [server, setServer] = useState<ServerInfo | null>(null)
  const [status, setStatus] = useState<ServerStatus | null | undefined>(undefined)
  const [game, setGame] = useState<GameStateEvent>({ state: 'idle' })
  const [progress, setProgress] = useState<ProgressEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [tools] = useState(() => document.getElementById(TITLEBAR_TOOLS_ID))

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

  const busy = game.state !== 'idle'
  const preparing = game.state === 'preparing'

  useEffect(() => {
    onPreparingChange(preparing)
    return () => onPreparingChange(false)
  }, [preparing, onPreparingChange])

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

  return (
    <>
      {tools &&
        createPortal(
          <button
            type="button"
            className="account"
            title="Paramètres"
            aria-label={`Paramètres (connecté : ${account.name})`}
            onClick={() => setSettingsOpen(true)}
          >
            <Avatar account={account} />
            <span className="account-name">{account.name}</span>
            <IconSettings width={15} height={15} />
          </button>,
          tools
        )}

      <div className="action">
        {preparing ? (
          <ProgressPanel progress={progress} />
        ) : (
          <>
            <button type="button" className="play" disabled={busy} onClick={() => void play()}>
              {game.state === 'running' ? (
                'En jeu'
              ) : (
                <>
                  <IconPlay width={19} height={19} /> Jouer
                </>
              )}
            </button>
            {game.state === 'running' ? (
              <p className="action-line">Le jeu est lancé. Bon jeu !</p>
            ) : error ? (
              <div className="action-line action-error" role="alert">
                <span className="action-error-text" title={error}>
                  {error}
                </span>
                <button type="button" className="link-button" onClick={() => void launcher.openLogsDirectory()}>
                  Ouvrir les logs
                </button>
              </div>
            ) : (
              <ServerLine status={status} />
            )}
          </>
        )}
      </div>

      {settingsOpen && (
        <SettingsDialog
          info={info}
          account={account}
          server={server}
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
    </>
  )
}
