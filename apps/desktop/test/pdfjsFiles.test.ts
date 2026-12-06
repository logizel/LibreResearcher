import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build, type Rolldown } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import { pdfjsFiles } from '../vite/pdfjsFiles'

const tmpDirs: string[] = []
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
        break
      } catch {
        if (attempts === 0) {
          // On Windows, SQLite WAL file locks may persist briefly after close().
          // The directory will be cleaned up by the OS temp cleaner.
        }
      }
    }
  }
})

async function filesWith(plugin: ReturnType<typeof pdfjsFiles>): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-pdfjs-'))
  tmpDirs.push(dir)
  fs.writeFileSync(path.join(dir, 'entry.js'), 'console.log(1)')
  const result = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [plugin],
    build: { write: false, rolldownOptions: { input: path.join(dir, 'entry.js') } },
  })) as Rolldown.RolldownOutput
  return result.output.map((o) => o.fileName)
}

describe('PDF.js files', () => {
  it('are beside the page, under fixed names', async () => {
    const files = await filesWith(pdfjsFiles())
    expect(files).toContain('pdfjs/wasm/openjpeg.wasm')
    expect(files).toContain('pdfjs/wasm/openjpeg_nowasm_fallback.js')
    expect(files.some((f) => f.startsWith('pdfjs/cmaps/'))).toBe(true)
    expect(files.some((f) => f.startsWith('pdfjs/standard_fonts/'))).toBe(true)
  })

  it('are left out, without an error, when the literature area has no PDF.js', async () => {
    const files = await filesWith(pdfjsFiles(null))
    expect(files.filter((f) => f.startsWith('pdfjs/'))).toEqual([])
  })
})
