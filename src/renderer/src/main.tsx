import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Police libre (OFL) embarquée : Archivo, variable en graisse et en largeur.
import '@fontsource-variable/archivo/wdth.css'
import { App } from './App'
import './styles.css'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)
