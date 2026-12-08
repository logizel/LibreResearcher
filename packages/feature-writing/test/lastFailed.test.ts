import type { Job } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { lastFailed } from '../src/screens/lastFailed'

const job = (id: string, status: Job['status'], type = 'writing.draft') =>
  ({ id, type, status, error: status === 'failed' ? 'boom' : null }) as unknown as Job

describe('lastFailed', () => {
  it('hides an old failure once a later job of the type succeeded', () => {
    expect(lastFailed([job('a', 'failed'), job('b', 'succeeded')], 'writing.draft')).toBeUndefined()
  })

  it('shows the newest job when it failed', () => {
    const jobs = [
      job('a', 'succeeded'),
      job('b', 'failed'),
      job('c', 'succeeded', 'writing.review'),
    ]
    expect(lastFailed(jobs, 'writing.draft')?.id).toBe('b')
  })
})
