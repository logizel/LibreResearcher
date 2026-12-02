import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import manifest from './package.json' with { type: 'json' }
import { contentSecurityPolicy } from './vite/csp'
import { rendererOnly } from './vite/rendererOnly'

const at = (file: string) => path.join(import.meta.dirname, file)

// Workspace packages export raw TypeScript, so they are bundled. Real npm dependencies of this app
// (better-sqlite3, sqlite-vec, electron-updater) stay external.
const workspacePackages = Object.keys(manifest.dependencies).filter((d) => d.startsWith('@libre/'))

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: workspacePackages },
      rolldownOptions: {
        input: { index: at('src/main/index.ts'), worker: at('src/worker/index.ts') },
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: at('src/preload/index.ts') },
        // A sandboxed preload must be one CommonJS file.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: at('src/renderer'),
    plugins: [rendererOnly(), react(), contentSecurityPolicy()],
    build: { rolldownOptions: { input: at('src/renderer/index.html') } },
  },
})
