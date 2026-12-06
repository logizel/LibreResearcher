import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Rolldown } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import { rendererOnly } from '../vite/rendererOnly'

const entry = fileURLToPath(new URL('../src/renderer/main.tsx', import.meta.url))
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

async function bundle(input: string): Promise<string[]> {
  const result = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [rendererOnly()],
    build: { write: false, minify: false, rolldownOptions: { input } },
  })) as Rolldown.RolldownOutput
  return result.output.flatMap((o) => (o.type === 'chunk' ? o.moduleIds : []))
}

function fixture(source: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-renderer-'))
  tmpDirs.push(dir)
  fs.writeFileSync(path.join(dir, 'leaf.ts'), source)
  fs.writeFileSync(path.join(dir, 'entry.ts'), "import './leaf'\n")
  return path.join(dir, 'entry.ts')
}

describe('renderer bundle', () => {
  it('contains no @libre/core, better-sqlite3 or Node builtin', async () => {
    const modules = await bundle(entry)
    const bad = modules.filter((id) =>
      /packages\/core\/|better-sqlite3|drizzle-orm|sqlite-vec|__vite-browser-external|^node:/.test(
        id,
      ),
    )
    expect(bad).toEqual([])
    // The graph was really walked: it reaches every feature package.
    for (const area of ['literature', 'ideas', 'writing', 'experiments']) {
      expect(modules.some((id) => id.includes(`feature-${area}/src/renderer`))).toBe(true)
    }
  }, 30_000)

  it.each([
    "import '@libre/core'",
    "import 'better-sqlite3'",
    "import 'node:fs'",
    "import 'fs/promises'",
  ])('the build fails on %s', async (source) => {
    await expect(bundle(fixture(`${source}\nexport {}\n`))).rejects.toThrow(/renderer/)
  })

  function withPackage(name: string, source: string): string {
    const entryFile = fixture(source)
    const dir = path.join(path.dirname(entryFile), 'node_modules', name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, main: 'index.js' }))
    fs.writeFileSync(path.join(dir, 'index.js'), 'export const marker = Math.random()\n')
    return entryFile
  }

  it.each(['events', 'buffer'])(
    'allows the npm package "%s", named like a builtin',
    async (name) => {
      const modules = await bundle(
        withPackage(name, `import { marker } from '${name}'\nconsole.log(marker)\n`),
      )
      expect(modules.some((id) => id.includes(`node_modules/${name}/index.js`))).toBe(true)
    },
  )

  it.each(['events', 'buffer'])('the build fails on the builtin "%s"', async (name) => {
    await expect(bundle(fixture(`import '${name}'\nexport {}\n`))).rejects.toThrow(/renderer/)
  })

  it('node: always means the builtin, even beside such a package', async () => {
    await expect(
      bundle(withPackage('events', "import 'node:events'\nexport {}\n")),
    ).rejects.toThrow(/renderer/)
  })
})
