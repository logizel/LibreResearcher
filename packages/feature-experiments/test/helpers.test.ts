import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { unifiedDiff } from '../src/diff'
import { listTree, parseRequirements, readFolderSetup, treeHash } from '../src/files'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })
})

function tempDir(files: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-exp-helpers-'))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  return dir
}

describe('unifiedDiff', () => {
  it('is empty for the same text', () => {
    expect(unifiedDiff('a\nb\n', 'a\nb\n', 'old', 'new')).toBe('')
  })

  it('writes one hunk with context, as diff -u does', () => {
    const before = 'a\nb\nc\nd\ne\n'
    const after = 'a\nb\nC\nd\ne\nf\n'
    expect(unifiedDiff(before, after, 'old', 'new')).toBe(
      '--- old\n+++ new\n@@ -1,5 +1,6 @@\n a\n b\n-c\n+C\n d\n e\n+f\n',
    )
  })

  it('handles a file that was empty', () => {
    expect(unifiedDiff('', 'x\n', 'old', 'new')).toBe('--- old\n+++ new\n@@ -0,0 +1,1 @@\n+x\n')
  })
})

describe('parseRequirements', () => {
  it('keeps pinned packages, sorted and once each, and drops comments', () => {
    expect(
      parseRequirements('# deps\nnumpy==2.3.5\n\nscipy==1.16.0  # stats\nnumpy==2.3.5\n'),
    ).toEqual(['numpy==2.3.5', 'scipy==1.16.0'])
  })

  it('refuses a range', () => {
    expect(() => parseRequirements('numpy>=2')).toThrow()
  })
})

describe('setup folders', () => {
  it('reads the scripts and data, and lists what it left out', async () => {
    const dir = tempDir({
      'method.py': 'print(1)\n',
      'eval.py': 'print(2)\n',
      'notes.md': 'hi',
      'data/public/a.csv': '1',
      'data/private/b.csv': '22',
    })
    const folder = await readFolderSetup(dir)
    expect(folder.files['prepare.py']).toBeNull()
    expect(folder.requirements).toEqual([])
    expect(folder.data).toEqual({
      files: [
        { path: 'data/private/b.csv', bytes: 2 },
        { path: 'data/public/a.csv', bytes: 1 },
      ],
      totalBytes: 3,
    })
    expect(folder.ignored).toEqual(['notes.md'])
    expect(folder.warnings).toEqual([])
  })

  it('needs method.py and eval.py', async () => {
    await expect(readFolderSetup(tempDir({ 'method.py': 'x' }))).rejects.toThrow(/no eval\.py/)
  })

  it('warns when the method would see no data', async () => {
    const dir = tempDir({ 'method.py': 'x', 'eval.py': 'y', 'data/labels.csv': '1' })
    expect((await readFolderSetup(dir)).warnings[0]).toMatch(/no public\/ folder/)
  })

  it('refuses links, so nothing outside the folder is read', async () => {
    const dir = tempDir({ 'data/a.csv': '1' })
    fs.symlinkSync(path.join(dir, 'data', 'a.csv'), path.join(dir, 'data', 'b.csv'))
    await expect(listTree(path.join(dir, 'data'))).rejects.toThrow(/is a link/)
  })
})

describe('treeHash', () => {
  it('changes when a file is renamed or changed', async () => {
    const dir = tempDir({ 'a.csv': '1' })
    const first = await treeHash(dir)
    fs.renameSync(path.join(dir, 'a.csv'), path.join(dir, 'b.csv'))
    const renamed = await treeHash(dir)
    fs.writeFileSync(path.join(dir, 'b.csv'), '2')
    const changed = await treeHash(dir)
    expect(new Set([first, renamed, changed]).size).toBe(3)
    expect(await treeHash(dir)).toBe(changed)
  })
})
