import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Polices libres (OFL) embarquées : Michroma pour les titres, Rajdhani pour l'interface.
import '@fontsource/michroma/latin-400.css'
import '@fontsource/rajdhani/latin-500.css'
import '@fontsource/rajdhani/latin-600.css'
import '@fontsource/rajdhani/latin-700.css'
import { App } from './App'
import './styles.css'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)
