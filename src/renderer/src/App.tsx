import { useEffect, useState } from 'react'
import type { AccountInfo, LauncherInfo } from '../../shared/types'
import { errorText, launcher } from './api'
import { HomeView } from './components/HomeView'
import { LoginView } from './components/LoginView'
import { ServerLogo } from './components/ServerLogo'
import { Space } from './components/Space'
import { TitleBar } from './components/TitleBar'
import { UpdateBanner } from './components/UpdateBanner'

export function App() {
  const [info, setInfo] = useState<LauncherInfo | null>(null)
  /** `undefined` tant que le compte n'est pas chargé. */
  const [account, setAccount] = useState<AccountInfo | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  /** Le jeu se prépare : saut en hyperespace. */
  const [preparing, setPreparing] = useState(false)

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
        <p className="alert" role="alert">
          {fatal}
        </p>
      </div>
    )
  } else if (!info || account === undefined) {
    content = (
      <div className="centered">
        <span className="spinner spinner-large" />
      </div>
    )
  } else {
    // Une seule scène : le décor et le logo restent en place, seule l'action change.
    content = (
      <div className="stage">
        <Space jumping={preparing} />
        <ServerLogo name={info.name} stoked={preparing} />
        {account ? (
          <HomeView
            info={info}
            account={account}
            onInfoChange={setInfo}
            onPreparingChange={setPreparing}
            onLogout={() => setAccount(null)}
            onSessionExpired={(message) => {
              setNotice(message)
              setAccount(null)
            }}
          />
        ) : (
          <LoginView
            info={info}
            notice={notice}
            onLogin={(next) => {
              setNotice(null)
              setAccount(next)
            }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="app">
      <TitleBar name={info?.shortName ?? ''} />
      <main className="app-body">
        {/* Dans le même plan que les fenêtres : leur voile le recouvre. */}
        <UpdateBanner />
        {content}
      </main>
    </div>
  )
}
