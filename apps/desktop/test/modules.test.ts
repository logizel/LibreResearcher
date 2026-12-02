import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { workerModules } from '../src/modules.worker'

const ORDER = ['literature', 'ideas', 'writing', 'experiments']

describe('module lists', () => {
  it('have all four areas in the same order', () => {
    expect(workerModules.map((m) => m.id)).toEqual(ORDER)
    // Read as text: importing it would run every screen here, outside a browser page, and a screen
    // may use a library that needs one (PDF.js does).
    const source = fs.readFileSync(new URL('../src/modules.ui.ts', import.meta.url), 'utf8')
    expect(source).toContain(`[${ORDER.map((id) => `${id}UI`).join(', ')}]`)
  })
})
