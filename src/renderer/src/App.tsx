import { useEffect, useState } from 'react'
import type { AccountInfo, LauncherInfo } from '../../shared/types'
import { errorText, launcher } from './api'
import { HomeView } from './components/HomeView'
import { LoginView } from './components/LoginView'
import { TitleBar } from './components/TitleBar'
import { UpdateBanner } from './components/UpdateBanner'

/** Décor spatial : nébuleuse, étoiles, planète et anneau, lignes de balayage holographiques. */
function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <div className="backdrop-stars" />
      <div className="backdrop-stars backdrop-stars-far" />
      <div className="backdrop-planet" />
      <div className="backdrop-ring" />
      <div className="backdrop-scanlines" />
    </div>
  )
}

export function App() {
  const [info, setInfo] = useState<LauncherInfo | null>(null)
  /** `undefined` tant que le compte n'est pas chargé. */
  const [account, setAccount] = useState<AccountInfo | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([launcher.getInfo(), launcher.getAccount()])
      .then(([loadedInfo, loadedAccount]) => {
        setInfo(loadedInfo)
        setAccount(loadedAccount)
      })
      .catch((e) => setFatal(errorText(e)))
  }, [])

  let content
  if (fatal) {
    content = (
      <div className="centered">
        <p className="alert alert-error">{fatal}</p>
      </div>
    )
  } else if (!info || account === undefined) {
    content = (
      <div className="centered">
        <span className="spinner" />
      </div>
    )
  } else if (account) {
    content = (
      <HomeView
        info={info}
        account={account}
        onInfoChange={setInfo}
        onLogout={() => setAccount(null)}
        onSessionExpired={(message) => {
          setNotice(message)
          setAccount(null)
        }}
      />
    )
  } else {
    content = (
      <LoginView
        info={info}
        notice={notice}
        onLogin={(next) => {
          setNotice(null)
          setAccount(next)
        }}
      />
    )
  }

  return (
    <div className="app">
      <Backdrop />
      <TitleBar title={`${info?.name ?? ''} Launcher`.trim()} />
      <main className="app-body">
        {/* Dans le même plan que les fenêtres : leur voile le recouvre. */}
        <UpdateBanner />
        {content}
      </main>
    </div>
  )
}
