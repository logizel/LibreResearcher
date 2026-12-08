import type { Job } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { agentRows } from '../src/renderer/shell/ShellSidebar'

const job = (id: string, type: string, status: Job['status']) =>
  ({ id, type, status, module: 'writing' }) as unknown as Job

describe('agentRows', () => {
  it('lists running jobs one by one and queued jobs once per type, newest first', () => {
    const rows = agentRows([
      job('a', 'writing.draft', 'running'),
      job('b', 'writing.verifyClaim', 'running'),
      job('c', 'writing.verifyClaim', 'queued'),
      job('d', 'writing.verifyClaim', 'queued'),
      job('e', 'writing.verifyClaim', 'queued'),
    ])
    expect(rows.map((r) => [r.job.id, r.queued])).toEqual([
      ['e', 3],
      ['b', 0],
      ['a', 0],
    ])
  })
})
