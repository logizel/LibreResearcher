import { describe, expect, it } from 'vitest'
import { latestReadySetup } from '../src/db/store'
import { setup } from './setup'

describe('latestReadySetup', () => {
  it('skips a setup whose every run failed, so a new one is drafted', () => {
    const { project } = setup()
    const addSetup = (id: string, createdAt: number) =>
      project.sqlite
        .prepare(
          `insert into exp_setups (id, gap_id, gap_description, job_id, source, status, proposal, metric, goal, created_at, updated_at)
           values (?, 'gap_1', 'Gap', 'job_1', 'agent', 'ready', '{}', 'accuracy', 'maximize', ?, ?)`,
        )
        .run(id, createdAt, createdAt)
    const addRun = (setupId: string, seq: number, score: number | null) =>
      project.sqlite
        .prepare(
          `insert into exp_runs (id, setup_id, job_id, seq, status, error, rationale, proposed_by, method_diff, method_path, metrics, score, kept, log_path, python_version, packages, started_at, duration_ms)
           values (?, ?, 'job_1', ?, ?, null, 'r', 'null', '', 'm', '{}', ?, 0, 'l', '3.12', '{}', 1, 1)`,
        )
        .run(`run_${setupId}_${seq}`, setupId, seq, score === null ? 'failed' : 'succeeded', score)

    addSetup('setup_old', 1)
    addRun('setup_old', 0, 0.5)
    addSetup('setup_broken', 2)
    addRun('setup_broken', 0, null)
    expect(latestReadySetup(project.db, 'gap_1')?.id).toBe('setup_old')

    addSetup('setup_new', 3)
    expect(latestReadySetup(project.db, 'gap_1')?.id).toBe('setup_new')
  })
})
