import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@libre/ui/tailwind.css'
import './app.css'
import { initTheme } from '@libre/ui'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { App } from './App'

initTheme()

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <HashRouter>
      <App />
    </HashRouter>,
  )
}
