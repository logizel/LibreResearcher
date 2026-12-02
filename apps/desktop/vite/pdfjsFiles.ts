import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { Plugin } from 'vite'

/** What PDF.js loads while it draws a page: image decoders, character maps and standard fonts. */
const FOLDERS = ['wasm', 'cmaps', 'standard_fonts', 'iccs']

/** Where the literature area's copy of PDF.js is, or null if it does not use PDF.js. */
function findPdfjs(): string | null {
  const literature = path.join(import.meta.dirname, '../../../packages/feature-literature')
  try {
    const require = createRequire(path.join(literature, 'package.json'))
    return path.dirname(require.resolve('pdfjs-dist/package.json'))
  } catch {
    return null
  }
}

/** Puts those folders at `pdfjs/` beside the page. PDF.js needs fixed names, so they are copied. */
export function pdfjsFiles(root: string | null = findPdfjs()): Plugin {
  return {
    name: 'libre:pdfjs-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [, folder, file] =
          /^\/pdfjs\/(\w+)\/([\w.-]+)$/.exec(req.url?.split('?')[0] ?? '') ?? []
        if (!root || !folder || !file || !FOLDERS.includes(folder)) return next()
        const source = path.join(root, folder, file)
        if (!fs.existsSync(source)) return next()
        if (file.endsWith('.js')) res.setHeader('content-type', 'text/javascript')
        if (file.endsWith('.wasm')) res.setHeader('content-type', 'application/wasm')
        res.end(fs.readFileSync(source))
      })
    },
    generateBundle() {
      if (!root) return
      for (const folder of FOLDERS) {
        const from = path.join(root, folder)
        if (!fs.existsSync(from)) continue
        for (const file of fs.readdirSync(from)) {
          const source = fs.readFileSync(path.join(from, file))
          this.emitFile({ type: 'asset', fileName: `pdfjs/${folder}/${file}`, source })
        }
      }
    },
  }
}
