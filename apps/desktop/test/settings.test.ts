import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSettingsStore } from '../src/main/settings'

const tmpDirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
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
const tmpFile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-settings-'))
  tmpDirs.push(dir)
  return path.join(dir, 'nested', 'settings.json')
}

describe('settings store', () => {
  it('starts empty and persists', () => {
    const file = tmpFile()
    const store = createSettingsStore(file)
    expect(store.get()).toEqual({ providers: [], assignments: [] })
    const settings = {
      providers: [{ id: 'oa', kind: 'openai' as const, family: 'gpt' }],
      assignments: [{ agentId: 'planner' as const, models: [{ providerId: 'oa', modelId: 'm' }] }],
    }
    store.set(settings)
    expect(createSettingsStore(file).get()).toEqual(settings)
  })

  it('keeps at most ten recent projects, newest first, without duplicates', () => {
    const store = createSettingsStore(tmpFile())
    for (let i = 0; i < 12; i++) store.addRecent({ dir: `/p${i}`, name: `P${i}` })
    store.addRecent({ dir: '/p5', name: 'renamed' })
    const recent = store.recent()
    expect(recent).toHaveLength(10)
    expect(recent[0]).toEqual({ dir: '/p5', name: 'renamed' })
    expect(recent.filter((r) => r.dir === '/p5')).toHaveLength(1)
  })

  it('treats a folder with a trailing slash as the same project', () => {
    const store = createSettingsStore(tmpFile())
    store.addRecent({ dir: '/home/me/bits/', name: 'bits' })
    store.addRecent({ dir: '/home/me/bits', name: 'bits' })
    expect(store.recent()).toEqual([{ dir: '/home/me/bits', name: 'bits' }])
  })

  it('moves an unreadable file aside instead of overwriting it', () => {
    const file = tmpFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '{ broken')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = createSettingsStore(file)
    store.set({ providers: [], assignments: [] })
    expect(fs.readFileSync(`${file}.bad`, 'utf8')).toBe('{ broken')
    expect(warn).toHaveBeenCalledOnce()
  })
})
