import { type JobRunner, listAudit, type ProjectHandle } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { setup } from './setup'

// Delete this file together with the demo job.

const TABLE = 'exp_demo_items'

const rowCount = (project: ProjectHandle) =>
  (project.sqlite.prepare(`select count(*) c from ${TABLE}`).get() as { c: number }).c

const rowLabels = (project: ProjectHandle) =>
  (
    project.sqlite.prepare(`select label from ${TABLE} order by label`).all() as { label: string }[]
  ).map((r) => r.label)

const demoAudit = (project: ProjectHandle, runner: JobRunner) =>
  listAudit(project.db, { jobId: runner.list()[0].id }).filter((a) => a.action === 'demo.done')

/** Enqueues the demo job and runs it up to its approval. Returns the pending approval's id. */
async function startDemo(runner: JobRunner, label: string) {
  runner.enqueue('experiments', 'experiments.demo', { label })
  await runner.tick()
  expect(runner.list()[0].status).toBe('waiting_approval')
  return runner.listApprovals('pending')[0].id
}

describe('experiments demo job', () => {
  it('progress, waits for approval, inserts one row, audits', async () => {
    const { project, runner, events } = setup()
    const approvalId = await startDemo(runner, 'a')

    expect(events).toContainEqual({
      type: 'progress',
      jobId: runner.list()[0].id,
      message: 'starting',
    })
    expect(runner.listApprovals('pending')[0]).toMatchObject({
      key: 'confirm',
      kind: 'generic',
      payload: { label: 'a' },
    })
    expect(rowCount(project)).toBe(0)

    runner.respond(approvalId, { decision: 'approved', value: true })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowCount(project)).toBe(1)
    expect(rowLabels(project)).toEqual(['a'])
    expect(demoAudit(project, runner)).toEqual([
      expect.objectContaining({
        actor: 'system',
        module: 'experiments',
        action: 'demo.done',
        model: null,
        promptHash: null,
      }),
    ])
  })

  it('an edited answer changes the label that is stored', async () => {
    const { project, runner } = setup()
    const approvalId = await startDemo(runner, 'a')

    runner.respond(approvalId, { decision: 'edited', value: { label: 'edited' } })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowLabels(project)).toEqual(['edited'])
    expect(demoAudit(project, runner)).toHaveLength(1)
  })

  it('a rejected answer stores nothing and writes no demo audit entry', async () => {
    const { project, runner } = setup()
    const approvalId = await startDemo(runner, 'a')

    runner.respond(approvalId, { decision: 'rejected', reason: 'no' })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowCount(project)).toBe(0)
    expect(demoAudit(project, runner)).toEqual([])
  })

  it('running again after it finished does not insert or audit twice', async () => {
    const { project, runner } = setup()
    runner.respond(await startDemo(runner, 'a'), { decision: 'approved' })
    await runner.tick()
    const jobId = runner.list()[0].id

    // A crash after the work but before the job was marked done: the job runs again.
    project.sqlite.prepare("update core_jobs set status = 'queued' where id = ?").run(jobId)
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowCount(project)).toBe(1)
    expect(demoAudit(project, runner)).toHaveLength(1)
  })

  it('the row id is stable even if the checkpoint was lost', async () => {
    const { project, runner } = setup()
    runner.respond(await startDemo(runner, 'a'), { decision: 'approved' })
    await runner.tick()
    const jobId = runner.list()[0].id

    project.sqlite
      .prepare("update core_jobs set status = 'queued', checkpoint = null where id = ?")
      .run(jobId)
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowCount(project)).toBe(1)
  })

  it('rejects input without a label', () => {
    const { runner } = setup()
    expect(() => runner.enqueue('experiments', 'experiments.demo', {})).toThrow()
  })

  it('an edited answer of the wrong shape fails the job and stores nothing', async () => {
    const { project, runner } = setup()
    const approvalId = await startDemo(runner, 'a')

    runner.respond(approvalId, { decision: 'edited', value: { lable: 'typo' } })
    await runner.tick()

    expect(runner.list()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/edited answer is not valid.*label/s),
    })
    expect(rowCount(project)).toBe(0)
  })
})
