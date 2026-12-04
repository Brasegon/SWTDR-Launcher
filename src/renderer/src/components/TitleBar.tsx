import { launcher } from '../api'
import markUrl from '../assets/icon.png'
import { IconClose, IconMinimize } from './Icons'

/** Emplacement de la barre de titre que la vue en cours remplit par un portail (le compte, à l'accueil). */
export const TITLEBAR_TOOLS_ID = 'titlebar-tools'

export function TitleBar({ name }: { name: string }) {
  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        {/* Marque du launcher : l'emblème de son icône. */}
        <img className="titlebar-mark" src={markUrl} alt="" draggable={false} />
        {name}
        <span className="titlebar-kind">Launcher</span>
      </div>
      <div id={TITLEBAR_TOOLS_ID} className="titlebar-tools" />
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
