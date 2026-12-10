import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import App from './App'
import { SettingsProvider } from './settings'

/**
 * Waits until the Wails bridge to Go is available. Right after a page load
 * (always in `wails dev`, sometimes in the app) the first calls can run before
 * it exists, which made settings silently fall back to their defaults.
 */
function whenBridgeReady(timeoutMs = 10000): Promise<void> {
  const ready = () => !!(window as any).go?.services?.Settings && !!(window as any).runtime
  return new Promise((resolve) => {
    if (ready()) return resolve()
    const started = Date.now()
    const timer = setInterval(() => {
      if (ready() || Date.now() - started > timeoutMs) {
        clearInterval(timer)
        resolve()
      }
    }, 25)
  })
}

whenBridgeReady().then(() => {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <SettingsProvider>
        <App />
      </SettingsProvider>
    </React.StrictMode>,
  )
})
