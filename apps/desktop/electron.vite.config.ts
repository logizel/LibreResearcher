import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { contentSecurityPolicy } from './vite/csp'
import { pdfjsFiles } from './vite/pdfjsFiles'
import { rendererOnly } from './vite/rendererOnly'

const at = (file: string) => path.join(import.meta.dirname, file)

// What package.json lists under `dependencies` stays external and is shipped as is (native modules
// and the updater). Everything else, including the workspace packages, is bundled.
export default defineConfig({
  main: {
    build: {
      externalizeDeps: true,
      rolldownOptions: {
        input: {
          index: at('src/main/index.ts'),
          worker: at('src/worker/index.ts'),
          // For tests only. electron-builder.yml leaves it out of the package.
          testModule: at('testing/module.ts'),
        },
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
    plugins: [rendererOnly(), react(), contentSecurityPolicy(), pdfjsFiles()],
    build: { rolldownOptions: { input: at('src/renderer/index.html') } },
  },
})
