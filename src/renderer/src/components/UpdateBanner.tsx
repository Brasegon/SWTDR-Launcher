import { useState } from 'react'
import { errorText, launcher } from '../api'
import { useUpdateStatus } from '../useUpdateStatus'

/** Bandeau discret : téléchargement en cours, puis « Redémarrer » quand la mise à jour est prête. */
export function UpdateBanner() {
  const status = useUpdateStatus()
  const [error, setError] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)

  if (status?.state === 'downloading') {
    return (
      <div className="update-banner" role="status">
        <span className="spinner spinner-dark" />
        Téléchargement de la mise à jour {status.version}
        {status.percent ? ` · ${status.percent} %` : '…'}
      </div>
    )
  }
  if (status?.state !== 'ready') return null

  async function restart() {
    setError(null)
    setRestarting(true)
    try {
      await launcher.installUpdate()
    } catch (e) {
      setError(errorText(e))
      setRestarting(false)
    }
  }

  return (
    <div className="update-banner update-banner-ready" role="status">
      <span>
        Mise à jour {status.version} prête
        {error && <span className="update-banner-error"> · {error}</span>}
      </span>
      <button type="button" className="update-banner-button" disabled={restarting} onClick={() => void restart()}>
        {restarting ? 'Redémarrage…' : 'Redémarrer'}
      </button>
    </div>
  )
}
