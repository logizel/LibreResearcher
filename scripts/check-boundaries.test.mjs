import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkBoundaries } from './check-boundaries.mjs'

const roots = []

function write(root, relPath, content) {
  const file = join(root, relPath)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'libre-boundaries-'))
  roots.push(root)
  for (const [relPath, content] of Object.entries(files)) write(root, relPath, content)
  return root
}

const pkg = (name, deps = {}) => JSON.stringify({ name, dependencies: deps })

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

describe('checkBoundaries', () => {
  it('accepts features that only use contracts, core and ui', () => {
    const okRoot = fixture({
      'packages/feature-writing/package.json': pkg('@libre/feature-writing', {
        '@libre/contracts': 'workspace:*',
        '@libre/core': 'workspace:*',
      }),
      'packages/feature-writing/src/a.ts': "import { x } from '@libre/contracts'\n",
      'packages/feature-literature/package.json': pkg('@libre/feature-literature'),
      'packages/feature-literature/src/b.tsx': "import { y } from './local'\n",
    })
    expect(checkBoundaries(okRoot)).toEqual([])
  })

  it('rejects a feature package that depends on another feature package', () => {
    const depRoot = fixture({
      'packages/feature-writing/package.json': pkg('@libre/feature-writing', {
        '@libre/feature-literature': 'workspace:*',
      }),
      'packages/feature-literature/package.json': pkg('@libre/feature-literature'),
    })
    expect(checkBoundaries(depRoot)).toEqual([
      expect.stringContaining('feature-writing depends on @libre/feature-literature'),
    ])
  })

  it('rejects relative imports that climb into a sibling feature package', () => {
    const relRoot = fixture({
      'packages/feature-writing/package.json': pkg('@libre/feature-writing'),
      'packages/feature-writing/src/x.ts': "import { y } from '../../feature-literature/src/y'\n",
      'packages/feature-literature/package.json': pkg('@libre/feature-literature'),
    })
    expect(checkBoundaries(relRoot)).toEqual([
      expect.stringContaining('feature-writing/src/x.ts imports ../../feature-literature'),
    ])
  })
})
