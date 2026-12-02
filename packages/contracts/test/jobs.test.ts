import { describe, expect, it } from 'vitest'
import { EnqueueJobRequestSchema, type ModuleId, sharedJob, sharedJobs } from '../src'
import { fixtures } from '../src/testing'

describe('shared jobs', () => {
  it('every name starts with the id of the area that owns it', () => {
    for (const [type, job] of Object.entries(sharedJobs)) {
      expect(type.startsWith(`${job.module}.`)).toBe(true)
    }
  })

  it('sharedJob makes a request that jobs:enqueue accepts', () => {
    const gapId = fixtures.gaps[0].id
    const request = sharedJob('writing.draft', { gapId })
    expect(request).toEqual({ module: 'writing', type: 'writing.draft', input: { gapId } })
    expect(EnqueueJobRequestSchema.parse(request)).toEqual(request)
    const module: ModuleId = request.module
    expect(module).toBe('writing')
  })

  it('a typo or a wrong input does not compile', () => {
    const wrong = () => {
      // @ts-expect-error: no such job
      sharedJob('writing.darft', { gapId: fixtures.gaps[0].id })
      // @ts-expect-error: the input needs a gap
      sharedJob('writing.draft', {})
    }
    expect(wrong).toBeTypeOf('function')
  })
})
