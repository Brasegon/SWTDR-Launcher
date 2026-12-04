import { useState, type FormEvent } from 'react'
import type { AccountInfo, LauncherInfo } from '../../../shared/types'
import { errorCodeOf, errorText, launcher } from '../api'
import { MicrosoftLogo } from './Icons'

interface Props {
  info: LauncherInfo
  notice: string | null
  onLogin: (account: AccountInfo) => void
}

/** Connexion : le bouton Microsoft prend la place de « Jouer », sous le logo. */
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
    <div className="action">
      <button type="button" className="button button-light" onClick={loginMicrosoft} disabled={busy !== null}>
        {busy === 'microsoft' ? <span className="spinner" /> : <MicrosoftLogo />}
        {busy === 'microsoft' ? 'Connexion en cours…' : 'Se connecter avec Microsoft'}
      </button>
      <p className="action-line">Avec le compte qui possède Minecraft: Java Edition.</p>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      {/* Visible uniquement en développement. */}
      {info.offlineAllowed && (
        <form className="offline" onSubmit={loginOffline}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Pseudo hors-ligne"
            placeholder="Pseudo hors-ligne (développement)"
            title="Ne fonctionne que sur un serveur en online-mode=false."
            maxLength={16}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="button" disabled={busy !== null || name.trim().length < 3}>
            Jouer hors-ligne
          </button>
        </form>
      )}
    </div>
  )
}
