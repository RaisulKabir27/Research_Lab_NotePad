import '@fontsource-variable/atkinson-hyperlegible-next/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { loadSettings } from './lib/settings'
import './styles.css'

const root = createRoot(document.getElementById('root')!)

loadSettings()
  .then(() =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
  .catch(() =>
    root.render(
      <div className="reader-message">
        <h1>ResearchLab cannot save on this device</h1>
        <p>
          The browser is blocking storage. Turn off Private Browsing, or open ResearchLab from its Home Screen
          icon.
        </p>
      </div>,
    ),
  )
