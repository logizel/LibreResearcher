import '@libre/ui/tailwind.css'
import './app.css'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { App } from './App'

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <HashRouter>
      <App />
    </HashRouter>,
  )
}
