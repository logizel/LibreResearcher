import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  coreMigrationsFolder,
  createJobRunner,
  createModelRegistry,
  type JobRunner,
  listAudit,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
  wirePorts,
} from '@libre/core'
import { afterEach, describe, expect, it } from 'vitest'
import { migrationsFolder } from '../src/migrations'
import { literatureUI } from '../src/renderer'
import { literatureModule } from '../src/worker'

const TABLE = 'lit_demo_items'
const tmpDirs: string[] = []
const projects: ProjectHandle[] = []

afterEach(() => {
  for (const p of projects.splice(0)) if (p.sqlite.open) p.close()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-literature-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [
    { id: 'core', migrationsFolder: coreMigrationsFolder },
    { id: literatureModule.id, migrationsFolder },
  ])
  projects.push(project)
  const events: RunnerEvent[] = []
  const runner = createJobRunner({
    project,
    modules: [literatureModule],
    ports: wirePorts([], { fakes: true }),
    models: createModelRegistry({
      settings: { providers: [], assignments: [] },
      getKey: () => null,
      fake: true,
    }),
    emit: (e) => events.push(e),
  })
  return { project, runner, events }
}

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
  runner.enqueue('literature', 'literature.demo', { label })
  await runner.tick()
  expect(runner.list()[0].status).toBe('waiting_approval')
  return runner.listApprovals('pending')[0].id
}

describe('literature module', () => {
  it('identifies itself and its tables', () => {
    expect(literatureModule).toMatchObject({ id: 'literature', tablePrefix: 'lit_' })
    expect(literatureModule.jobs.map((j) => j.type)).toEqual(['literature.demo'])
    expect(literatureUI.id).toBe('literature')
  })

  it('migrates its demo table with its own tracking table', () => {
    const { project } = setup()
    const tables = (
      project.sqlite.prepare("select name from sqlite_master where type = 'table'").all() as {
        name: string
      }[]
    ).map((t) => t.name)
    expect(tables).toContain(TABLE)
    expect(tables).toContain('__drizzle_migrations_literature')
  })

  it('demo job: progress, waits for approval, inserts one row, audits', async () => {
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
        module: 'literature',
        action: 'demo.done',
        model: null,
        promptHash: null,
      }),
    ])
  })

  it('demo job: an edited answer changes the label that is stored', async () => {
    const { project, runner } = setup()
    const approvalId = await startDemo(runner, 'a')

    runner.respond(approvalId, { decision: 'edited', value: { label: 'edited' } })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowLabels(project)).toEqual(['edited'])
    expect(demoAudit(project, runner)).toHaveLength(1)
  })

  it('demo job: a rejected answer stores nothing and writes no demo audit entry', async () => {
    const { project, runner } = setup()
    const approvalId = await startDemo(runner, 'a')

    runner.respond(approvalId, { decision: 'rejected', reason: 'no' })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(rowCount(project)).toBe(0)
    expect(demoAudit(project, runner)).toEqual([])
  })

  it('demo job: running again after it finished does not insert or audit twice', async () => {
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

  it('demo job: the row id is stable even if the checkpoint was lost', async () => {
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

  it('demo job rejects input without a label', () => {
    const { runner } = setup()
    expect(() => runner.enqueue('literature', 'literature.demo', {})).toThrow()
  })

  it('provides the literature ports (fakes for now)', () => {
    const { project } = setup()
    const provided = literatureModule.providePorts?.(project.db) ?? {}
    expect(Object.keys(provided).sort()).toEqual([
      'embed',
      'evidence',
      'papers',
      'passages',
      'search',
    ])
    // Wiring on top of the fakes must not collide with them.
    expect(() => wirePorts([provided], { fakes: true })).not.toThrow()
  })

  it('exposes a nav entry and a route for each screen', () => {
    expect(literatureUI.nav).toEqual([{ label: 'Literature', path: '/literature' }])
    expect(literatureUI.routes.map((r) => r.path)).toEqual(['/literature'])
  })
})
