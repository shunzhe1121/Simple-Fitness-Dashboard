import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/theme'
import App from './App'

// The 1.x page registered a pass-through service worker at /sw.js; drop it on browsers that still have it
navigator.serviceWorker?.getRegistrations().then((list) => list.forEach((r) => void r.unregister())).catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
