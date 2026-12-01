import type { ProgressEvent } from '../../../shared/types'
import { formatBytes } from '../format'

export function ProgressPanel({ progress }: { progress: ProgressEvent | null }) {
  const total = progress?.total ?? 0
  const current = Math.min(progress?.current ?? 0, total)
  const percent = total > 0 ? (current / total) * 100 : null
  const detail =
    percent === null
      ? null
      : progress?.unit === 'bytes'
        ? `${formatBytes(current)} / ${formatBytes(total)}`
        : `${current} / ${total}`

  return (
    <div className="progress" aria-live="polite">
      <div className="progress-head">
        {progress && (
          <span className="progress-step">
            Étape {progress.step}/{progress.totalSteps}
          </span>
        )}
        <span className="progress-label">{progress?.label ?? 'Préparation…'}</span>
        {detail && (
          <span className="progress-value">
            {detail} · {Math.floor(percent ?? 0)} %
          </span>
        )}
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent === null ? undefined : Math.floor(percent)}
      >
        <div
          className={percent === null ? 'progress-fill progress-fill-indeterminate' : 'progress-fill'}
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
    </div>
  )
}
