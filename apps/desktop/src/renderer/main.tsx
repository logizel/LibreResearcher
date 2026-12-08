import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@libre/ui/tailwind.css'
import './app.css'
import { initTheme, trackJobProgress } from '@libre/ui'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { App } from './App'

initTheme()
// Before the first screen, so a screen opened while a job runs still shows its progress.
trackJobProgress()

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <HashRouter>
      <App />
    </HashRouter>,
  )
}
