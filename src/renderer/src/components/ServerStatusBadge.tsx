import type { ServerStatus } from '../../../shared/types'

/** `undefined` : chargement en cours ; `null` : aucun serveur configuré. */
export function ServerStatusBadge({ status }: { status: ServerStatus | null | undefined }) {
  if (status === null) return null
  if (status === undefined) {
    return (
      <div className="status">
        <span className="status-dot status-dot-pending" />
        Recherche du serveur…
      </div>
    )
  }
  if (!status.online) {
    return (
      <div className="status">
        <span className="status-dot status-dot-offline" />
        Serveur hors ligne
      </div>
    )
  }
  return (
    <div className="status">
      <span className="status-dot status-dot-online" />
      <span>En ligne</span>
      {status.playersOnline !== undefined && (
        <span className="status-detail">
          {status.playersOnline} / {status.playersMax ?? '?'} joueurs
        </span>
      )}
      {status.latencyMs !== undefined && <span className="status-detail">{status.latencyMs} ms</span>}
    </div>
  )
}
