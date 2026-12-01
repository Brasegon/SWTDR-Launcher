import { useState, type FormEvent } from 'react'
import type { AccountInfo, LauncherInfo } from '../../../shared/types'
import { errorCodeOf, errorText, launcher } from '../api'
import { MicrosoftLogo } from './Icons'
import { ServerTitle } from './ServerTitle'

interface Props {
  info: LauncherInfo
  notice: string | null
  onLogin: (account: AccountInfo) => void
}

export function LoginView({ info, notice, onLogin }: Props) {
  const [busy, setBusy] = useState<'microsoft' | 'offline' | null>(null)
  const [error, setError] = useState<string | null>(notice)
  const [name, setName] = useState('')

  async function loginMicrosoft() {
    setBusy('microsoft')
    setError(null)
    try {
      onLogin(await launcher.loginMicrosoft())
    } catch (e) {
      if (errorCodeOf(e) !== 'LOGIN_CANCELLED') setError(errorText(e))
      setBusy(null)
    }
  }

  async function loginOffline(event: FormEvent) {
    event.preventDefault()
    setBusy('offline')
    setError(null)
    try {
      onLogin(await launcher.loginOffline(name))
    } catch (e) {
      setError(errorText(e))
      setBusy(null)
    }
  }

  return (
    <div className="login">
      <div className="login-card">
        <p className="eyebrow">Launcher officiel</p>
        <ServerTitle className="login-title" name={info.name} />
        <p className="login-subtitle">
          Connecte-toi avec le compte Microsoft qui possède Minecraft: Java Edition pour rejoindre le
          serveur.
        </p>

        <button
          type="button"
          className="button button-microsoft"
          onClick={loginMicrosoft}
          disabled={busy !== null}
        >
          {busy === 'microsoft' ? <span className="spinner spinner-sm" /> : <MicrosoftLogo />}
          {busy === 'microsoft' ? 'Connexion en cours…' : 'Se connecter avec Microsoft'}
        </button>

        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        {info.offlineAllowed && (
          <form className="offline" onSubmit={loginOffline}>
            <div className="divider">
              <span>Développement</span>
            </div>
            <label className="field-label" htmlFor="offline-name">
              Pseudo hors-ligne
            </label>
            <div className="offline-row">
              <input
                id="offline-name"
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Steve"
                maxLength={16}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="submit"
                className="button button-secondary"
                disabled={busy !== null || name.trim().length < 3}
              >
                Jouer hors-ligne
              </button>
            </div>
            <p className="field-hint">
              Visible uniquement en développement, pour tester le launcher. Ne fonctionne que sur un
              serveur en <code>online-mode=false</code>.
            </p>
          </form>
        )}
      </div>
    </div>
  )
}
