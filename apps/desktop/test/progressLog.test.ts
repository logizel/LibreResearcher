import type { JobId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { createProgressLog } from '../src/main/progressLog'

const job = 'job_1' as JobId

describe('the progress log main keeps for a window that loads again', () => {
  it('keeps the newest messages of each job, and forgets them when the project changes', () => {
    const log = createProgressLog(2)
    for (const message of ['one', 'two', 'three'])
      log.record('jobs:progress', { jobId: job, message })
    log.record('jobs:updated', { id: job } as never)
    expect(log.all()[job]?.map((e) => e.message)).toEqual(['two', 'three'])
    log.record('project:changed', { project: null })
    expect(log.all()).toEqual({})
  })

  it('keeps only the newest version of a streaming draft', () => {
    const log = createProgressLog()
    log.record('jobs:progress', { jobId: job, message: 'Drafting', data: { text: 'A' } })
    log.record('jobs:progress', { jobId: job, message: 'Drafting', data: { text: 'AB' } })
    expect(log.all()[job]).toEqual([{ jobId: job, message: 'Drafting', data: { text: 'AB' } }])
  })
})
