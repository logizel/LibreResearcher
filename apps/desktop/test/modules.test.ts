import fs from 'node:fs'
import { checkSharedJobs } from '@libre/core'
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

  // An area that starts another area's job checks its input against the schema in contracts, so
  // the owner's handler must use exactly that schema. CI fails here before the app would.
  it('use the input schemas from sharedJobs for the jobs other areas start', () => {
    expect(() => checkSharedJobs(workerModules)).not.toThrow()
  })
})
