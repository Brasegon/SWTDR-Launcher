import { launcher } from '../api'
import { IconClose, IconMinimize } from './Icons'

export function TitleBar({ title }: { title: string }) {
  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <span className="titlebar-logo" aria-hidden="true" />
        {title}
      </div>
      <div className="titlebar-controls">
        <button
          type="button"
          className="titlebar-button"
          aria-label="Réduire"
          onClick={() => launcher.windowMinimize()}
        >
          <IconMinimize width={16} height={16} />
        </button>
        <button
          type="button"
          className="titlebar-button titlebar-button-close"
          aria-label="Fermer"
          onClick={() => launcher.windowClose()}
        >
          <IconClose width={16} height={16} />
        </button>
      </div>
    </header>
  )
}
