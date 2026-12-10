import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import App from './App'
import { SettingsProvider } from './settings'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SettingsProvider>
      <App />
    </SettingsProvider>
  </React.StrictMode>,
)
