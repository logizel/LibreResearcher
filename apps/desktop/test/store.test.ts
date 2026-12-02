import type { Approval, Job } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { emptyWorkspace, reduceWorkspace } from '../src/renderer/store'

const job = (id: string, status: Job['status'], createdAt = 1) => ({ id, status, createdAt }) as Job
const approval = (id: string, status: Approval['status']) => ({ id, status }) as Approval

describe('workspace store', () => {
  it('adds and replaces jobs and approvals by id, keeping order', () => {
    let s = emptyWorkspace
    s = reduceWorkspace(s, { type: 'job', job: job('a', 'queued') })
    s = reduceWorkspace(s, { type: 'job', job: job('b', 'queued') })
    s = reduceWorkspace(s, { type: 'job', job: job('a', 'succeeded') })
    expect(s.jobs.map((j) => [j.id, j.status])).toEqual([
      ['a', 'succeeded'],
      ['b', 'queued'],
    ])
    s = reduceWorkspace(s, { type: 'approval', approval: approval('x', 'pending') })
    s = reduceWorkspace(s, { type: 'approval', approval: approval('x', 'approved') })
    expect(s.approvals).toEqual([approval('x', 'approved')])
  })

  it('collects progress per job and keeps the newest 500 messages', () => {
    let s = emptyWorkspace
    for (let i = 0; i < 510; i++) {
      s = reduceWorkspace(s, {
        type: 'progress',
        event: { jobId: 'a' as Job['id'], message: `${i}` },
      })
    }
    expect(s.progress.a).toHaveLength(500)
    expect(s.progress.a?.at(-1)?.message).toBe('509')
  })

  it('opening a project clears the previous one', () => {
    const before = reduceWorkspace(emptyWorkspace, { type: 'job', job: job('a', 'queued') })
    const after = reduceWorkspace(before, { type: 'opened', project: null })
    expect(after).toEqual(emptyWorkspace)
  })

  it('loading one list does not undo an update to the other', () => {
    let s = reduceWorkspace(emptyWorkspace, { type: 'opened', project: null })
    s = reduceWorkspace(s, { type: 'jobs', jobs: [job('a', 'running')] })
    s = reduceWorkspace(s, { type: 'job', job: job('a', 'succeeded') })
    s = reduceWorkspace(s, { type: 'approvals', approvals: [approval('x', 'pending')] })
    expect(s.jobs.map((j) => j.status)).toEqual(['succeeded'])
    expect(s.approvals).toEqual([approval('x', 'pending')])
  })
})
