import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { AppStatus, Theme } from '../shared/api'
import { call } from './api'
import { AppProvider } from './app-context'
import { LockScreen } from './screens/lock-screen'
import { Shell } from './screens/shell'
import { Wizard } from './wizard/wizard'
import './theme/app.css'

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

function useTheme(theme: Theme | undefined): void {
  useEffect(() => {
    if (!theme) return
    const apply = (): void => {
      document.documentElement.dataset['theme'] = theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : theme
    }
    apply()
    darkQuery.addEventListener('change', apply)
    return () => darkQuery.removeEventListener('change', apply)
  }, [theme])
}

/** Tells the main process that someone is here, at most every ten seconds. */
function useActivity(): void {
  useEffect(() => {
    let last = 0
    const ping = (): void => {
      if (Date.now() - last < 10_000) return
      last = Date.now()
      void call('app.activity')
    }
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const
    for (const name of events) window.addEventListener(name, ping, { passive: true })
    return () => {
      for (const name of events) window.removeEventListener(name, ping)
    }
  }, [])
}

function App() {
  const [status, setStatus] = useState<AppStatus>()
  // Setup stays open after the budget exists, to show the recovery key.
  const [settingUp, setSettingUp] = useState(false)
  const reload = useCallback(async () => {
    const next = await call('app.status')
    setStatus(next)
    setSettingUp((busy) => (next.state === 'locked' ? false : busy || next.state === 'new'))
  }, [])
  const finishSetup = useCallback(async () => {
    const next = await call('app.status')
    setStatus(next)
    setSettingUp(false)
  }, [])
  useEffect(() => void reload(), [reload])
  useTheme(status?.theme)
  useActivity()

  if (!status) return null
  return (
    <AppProvider key={status.state} status={status} reloadStatus={reload}>
      {settingUp ? <Wizard onDone={() => void finishSetup()} /> : status.state === 'locked' ? <LockScreen /> : <Shell />}
    </AppProvider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
