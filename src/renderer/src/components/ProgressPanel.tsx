import type { CSSProperties } from 'react'
import type { ProgressEvent } from '../../../shared/types'
import { formatBytes } from '../format'

/** Préparation du jeu : l'étape en cours et une barre fine, à la place du bouton « Jouer ». */
export function ProgressPanel({ progress }: { progress: ProgressEvent | null }) {
  const total = progress?.total ?? 0
  const current = Math.min(progress?.current ?? 0, total)
  const percent = total > 0 ? (current / total) * 100 : null
  const detail =
    percent === null
      ? null
      : progress?.unit === 'bytes'
        ? `${formatBytes(current)} sur ${formatBytes(total)}`
        : `${current} sur ${total}`

  return (
    <div className="progress" aria-live="polite">
      <div className="progress-head">
        <span className="progress-label">{progress?.label ?? 'Préparation…'}</span>
        {percent !== null && <span className="progress-percent">{Math.floor(percent)} %</span>}
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent === null ? undefined : Math.floor(percent)}
      >
        <div
          className={percent === null ? 'progress-fill progress-fill-unknown' : 'progress-fill'}
          style={percent === null ? undefined : ({ '--level': `${percent}%` } as CSSProperties)}
        />
      </div>
      <div className="progress-foot">
        <span>{progress && `Étape ${progress.step} sur ${progress.totalSteps}`}</span>
        {detail && <span>{detail}</span>}
      </div>
    </div>
  )
}
