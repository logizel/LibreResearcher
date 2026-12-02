import { describe, expect, it } from 'vitest'
import { RunSchema } from '../src'
import { fixtures } from '../src/testing'

describe('experiments schemas', () => {
  it('fixtures conform', () => {
    for (const r of fixtures.runs) expect(RunSchema.parse(r)).toEqual(r)
  })
})
