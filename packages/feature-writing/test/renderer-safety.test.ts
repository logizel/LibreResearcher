import fs from 'node:fs'
import { builtinModules } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'

const renderer = fileURLToPath(new URL('../src/renderer.tsx', import.meta.url))

/** Packages the renderer must never reach: they need Node, and the renderer is a browser page. */
const FORBIDDEN = ['@libre/core', 'better-sqlite3', 'drizzle-orm', 'drizzle-kit', 'sqlite-vec']

const NODE_BUILTINS = new Set(builtinModules)

const packageName = (spec: string) =>
  spec
    .split('/')
    .slice(0, spec.startsWith('@') ? 2 : 1)
    .join('/')

/**
 * Bundles `entry` and returns every external module it imports, following relative imports and
 * the workspace packages `@libre/ui` and `@libre/contracts` into their source. Third-party
 * packages are recorded, not followed.
 */
async function externalImports(entry: string): Promise<string[]> {
  const seen = new Set<string>()
  const recorder: Plugin = {
    name: 'record-externals',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        !importer ||
        source.startsWith('.') ||
        source.startsWith('/') ||
        source.startsWith('\0')
      ) {
        return null
      }
      const isBuiltin = source.startsWith('node:') || NODE_BUILTINS.has(source.split('/')[0] ?? '')
      const name = isBuiltin ? source : packageName(source)
      // Workspace packages other than core are bundled so their own imports are checked too.
      if (name.startsWith('@libre/') && name !== '@libre/core') return null
      seen.add(name)
      return { id: source, external: true }
    },
  }
  await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [recorder],
    build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'bundle' } },
  })
  return [...seen].sort()
}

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

describe('renderer entry', () => {
  it('reaches no Node builtin, @libre/core, database or ORM package', async () => {
    const imports = await externalImports(renderer)
    const bad = imports.filter(
      (name) => name.startsWith('node:') || NODE_BUILTINS.has(name) || FORBIDDEN.includes(name),
    )
    expect(bad).toEqual([])
    // The graph was really walked: React is reached through the screens.
    expect(imports).toContain('react')
  })

  it('the guard catches a forbidden import when there is one', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-guard-'))
    tmpDirs.push(dir)
    fs.writeFileSync(
      path.join(dir, 'leaf.ts'),
      "import 'node:fs'\nimport '@libre/core'\nexport {}\n",
    )
    fs.writeFileSync(path.join(dir, 'entry.ts'), "import './leaf'\nexport {}\n")
    expect(await externalImports(path.join(dir, 'entry.ts'))).toEqual(['@libre/core', 'node:fs'])
  })
})
