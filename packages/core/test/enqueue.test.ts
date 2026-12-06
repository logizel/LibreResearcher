import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  type FeatureModule,
  type JobContext,
  type JobHandler,
  type JobId,
  sharedJob,
} from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  ChildLimitError,
  coreJobs,
  createJobRunner,
  DEFAULT_CHILD_LIMITS,
  type JobRunnerOptions,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
} from '../src/index'

const tmpDirs: string[] = []
const handles: ProjectHandle[] = []
afterEach(() => {
  for (const h of handles.splice(0)) {
    try {
      h.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
  }
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
        break
      } catch {
        if (attempts === 0) {
          // On Windows, SQLite WAL file locks may persist briefly after close().
          // The directory will be cleaned up by the OS temp cleaner.
        }
      }
    }
  }
})

type Run = (ctx: JobContext, input: unknown) => Promise<unknown>

const job = (type: string, run: Run): JobHandler<unknown> => ({ type, input: z.unknown(), run })

function setup(
  literature: JobHandler<unknown>[],
  writing: JobHandler<unknown>[] = [],
  extra: Partial<JobRunnerOptions> = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-enqueue-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [])
  handles.push(project)
  const modules: FeatureModule[] = [
    { id: 'literature', tablePrefix: 'lit_', jobs: literature },
    { id: 'writing', tablePrefix: 'wr_', jobs: writing },
  ]
  const events: RunnerEvent[] = []
  const runner = createJobRunner({
    project,
    modules,
    ports: createFakePorts(),
    models: { forAgent: () => [] },
    emit: (e) => events.push(e),
    sleep: async () => {},
    ...extra,
  })
  return { dir, project, runner, events }
}

const child = (n: unknown) => ({ module: 'writing' as const, type: 'child', input: { n } })

describe('ctx.enqueue', () => {
  it('starts a job of another area, which runs in the same tick', async () => {
    const inputs: unknown[] = []
    const ids: JobId[] = []
    const { runner, events } = setup(
      [job('parent', async (ctx) => ids.push(ctx.enqueue('a', child(1))))],
      [job('child', async (_ctx, input) => inputs.push(input))],
    )
    const parent = runner.enqueue('literature', 'parent', null)
    await runner.tick()
    expect(inputs).toEqual([{ n: 1 }])
    const jobs = runner.list()
    expect(jobs.map((j) => [j.module, j.type, j.status])).toEqual([
      ['literature', 'parent', 'succeeded'],
      ['writing', 'child', 'succeeded'],
    ])
    expect(jobs[0]?.parentJobId).toBeNull()
    expect(jobs[1]).toMatchObject({ id: ids[0], parentJobId: parent })
    expect(Object.keys(jobs[1] ?? {})).not.toContain('parentKey')
    expect(events).toContainEqual({
      type: 'job',
      job: expect.objectContaining({ id: ids[0], status: 'queued' }),
    })
  })

  it('the same key in the same job is the same new job, across an approval', async () => {
    const ids: JobId[] = []
    const { runner } = setup(
      [
        job('parent', async (ctx) => {
          ids.push(ctx.enqueue('a', child(ids.length)))
          ctx.approval('ok', 'generic', null)
        }),
      ],
      [job('child', async () => {})],
    )
    runner.enqueue('literature', 'parent', null)
    await runner.tick()
    runner.respond(runner.listApprovals('pending')[0]?.id as never, { decision: 'approved' })
    await runner.tick()
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
    expect(runner.list()).toHaveLength(2)
    expect(runner.list()[1]?.input).toEqual({ n: 0 })
  })

  it('a retry after an error does not start the job again', async () => {
    let runs = 0
    const { runner } = setup(
      [
        job('parent', async (ctx) => {
          ctx.enqueue('a', child(1))
          if (++runs < 3) throw new Error('flaky')
        }),
      ],
      [job('child', async () => {})],
    )
    runner.enqueue('literature', 'parent', null)
    await runner.tick()
    expect(runs).toBe(3)
    expect(runner.list().map((j) => j.status)).toEqual(['succeeded', 'succeeded'])
  })

  it('a crash after the new job was stored does not start it again', async () => {
    let runs = 0
    const { runner, project } = setup(
      [
        job('parent', async (ctx) => {
          runs++
          ctx.enqueue('a', child(1))
        }),
      ],
      [job('child', async () => {})],
    )
    const id = runner.enqueue('literature', 'parent', null)
    await runner.tick()
    // As if the app had crashed right after `enqueue`: the parent was still running.
    project.db.update(coreJobs).set({ status: 'running' }).run()
    runner.recover()
    await runner.tick()
    expect(runs).toBe(2)
    expect(runner.list().filter((j) => j.parentJobId === id)).toHaveLength(1)
  })

  it('other keys and other parents make other jobs', async () => {
    const { runner } = setup(
      [
        job('parent', async (ctx) => {
          ctx.enqueue('a', child(1))
          ctx.enqueue('b', child(2))
        }),
      ],
      [job('child', async () => {})],
    )
    runner.enqueue('literature', 'parent', null)
    runner.enqueue('literature', 'parent', null)
    await runner.tick()
    expect(runner.list().filter((j) => j.type === 'child')).toHaveLength(4)
  })

  it('the database refuses a second job for the same parent and key', () => {
    const { runner, project } = setup([job('parent', async () => {})])
    const id = runner.enqueue('literature', 'parent', null)
    const insert = (newId: string, parentKey: string | null) =>
      project.sqlite
        .prepare(
          `insert into core_jobs (id, module, type, status, input, created_at, updated_at, parent_job_id, parent_key)
           values (?, 'writing', 'child', 'queued', 'null', 1, 1, ?, ?)`,
        )
        .run(newId, parentKey === null ? null : id, parentKey)
    insert('job_1', 'a')
    expect(() => insert('job_2', 'a')).toThrow(/unique/i)
    insert('job_3', 'b')
    // Jobs without a parent never collide.
    insert('job_4', null)
    insert('job_5', null)
  })

  it('refuses an unknown type and a bad input, which fails the parent clearly', async () => {
    const strict: JobHandler<unknown> = {
      type: 'strict',
      input: z.object({ n: z.number() }),
      run: async () => {},
    }
    const { runner } = setup(
      [
        job('typo', async (ctx) => ctx.enqueue('a', { ...child(1), type: 'chidl' })),
        job('bad', async (ctx) => ctx.enqueue('a', { ...child('x'), type: 'strict' })),
      ],
      [strict],
    )
    runner.enqueue('literature', 'typo', null)
    runner.enqueue('literature', 'bad', null)
    await runner.tick()
    const jobs = runner.list()
    expect(jobs).toHaveLength(2)
    expect(jobs[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/chidl/) })
    expect(jobs[1]).toMatchObject({ status: 'failed', error: expect.stringMatching(/number/) })
  })

  it('a shared job its owner has not built yet does not fail the one who asked', async () => {
    const { runner } = setup([
      job('parent', async (ctx) =>
        ctx.enqueue('draft', sharedJob('writing.draft', { gapId: fixtures.gaps[0].id })),
      ),
      job('wrong', async (ctx) =>
        ctx.enqueue('draft', { module: 'writing', type: 'writing.draft', input: {} }),
      ),
    ])
    runner.enqueue('literature', 'parent', null)
    runner.enqueue('literature', 'wrong', null)
    await runner.tick()
    expect(runner.list().map((j) => [j.type, j.status])).toEqual([
      ['parent', 'succeeded'],
      ['wrong', 'failed'],
      ['writing.draft', 'failed'],
    ])
    expect(runner.list()[2]?.error).toMatch(/"writing\.draft".*not available yet/)
  })

  it('a job may be started without any input, and an approval may show nothing', async () => {
    const inputs: unknown[] = []
    const { runner } = setup([
      job('parent', async (ctx, input) => {
        inputs.push(input)
        ctx.approval('ok', 'generic', undefined)
      }),
    ])
    runner.enqueue('literature', 'parent', undefined)
    await runner.tick()
    expect(inputs).toEqual([null])
    expect(runner.listApprovals()[0]).toMatchObject({ status: 'pending', payload: null })
  })

  it('stays refused after the run has ended', async () => {
    let kept: JobContext | undefined
    const { runner } = setup([
      job('parent', async (ctx) => {
        kept = ctx
      }),
    ])
    runner.enqueue('literature', 'parent', null)
    await runner.tick()
    expect(() => kept?.enqueue('late', child(1))).toThrow(/ended/)
    expect(runner.list()).toHaveLength(1)
  })
})

describe('limits on jobs that start jobs', () => {
  it('are 1000 jobs per job and 10 levels deep by default', () => {
    expect(DEFAULT_CHILD_LIMITS).toEqual({ perJob: 1000, depth: 10 })
  })

  it('one job may start 1000 jobs, and the next one fails it for good', async () => {
    const childRuns = vi.fn()
    let refused: unknown
    const { runner } = setup(
      [
        job('fan', async (ctx) => {
          for (let n = 0; n < 1000; n++) ctx.enqueue(`paper:${n}`, child(n))
          try {
            ctx.enqueue('one more', child(1000))
          } catch (e) {
            // Catching it does not help: the job still fails.
            refused = e
          }
        }),
      ],
      [job('child', async () => childRuns())],
    )
    const parent = runner.enqueue('literature', 'fan', null)
    await runner.tick()
    expect(refused).toBeInstanceOf(ChildLimitError)
    const jobs = runner.list()
    expect(jobs[0]).toMatchObject({
      id: parent,
      status: 'failed',
      attempts: 1,
      error: `Job ${parent} has already started 1000 jobs, the most one job may start`,
    })
    // The jobs it started before the limit stay, and run.
    expect(jobs).toHaveLength(1001)
    expect(childRuns).toHaveBeenCalledTimes(1000)
    // 1001 jobs: well under a second on Linux, several seconds on Windows CI.
  }, 60_000)

  it('counts every run of the job, but not the same key twice', async () => {
    const { runner } = setup(
      [
        job('parent', async (ctx) => {
          ctx.enqueue('a', child(1))
          ctx.enqueue('b', child(2))
          ctx.approval('go', 'generic', {})
          // After the approval the handler runs again: `a` and `b` are the same jobs as before.
          ctx.enqueue('a', child(1))
          ctx.enqueue('b', child(2))
          ctx.enqueue('c', child(3))
        }),
      ],
      [job('child', async () => {})],
      { childLimits: { perJob: 2 } },
    )
    const parent = runner.enqueue('literature', 'parent', null)
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    runner.respond(approval?.id as never, { decision: 'approved', value: {} })
    await runner.tick()
    const failed = runner.list().find((j) => j.id === parent)
    expect(failed).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/started 2 jobs/),
    })
    expect(runner.list().filter((j) => j.parentJobId === parent)).toHaveLength(2)
  })

  it('a chain of jobs that start jobs may go 10 levels deep, and no deeper', async () => {
    const { runner } = setup([
      job('chain', async (ctx) =>
        ctx.enqueue('next', { module: 'literature', type: 'chain', input: null }),
      ),
    ])
    const first = runner.enqueue('literature', 'chain', null)
    await runner.tick()
    const jobs = runner.list()
    // The first job and 10 levels below it.
    expect(jobs).toHaveLength(11)
    expect(jobs.slice(0, 10).every((j) => j.status === 'succeeded')).toBe(true)
    const last = jobs[10]
    expect(last).toMatchObject({
      status: 'failed',
      attempts: 1,
      error: `Job ${last?.id} may not start a job: jobs that start jobs may go at most 10 levels deep`,
    })
    // Each job is one level below the one before it.
    for (let n = 1; n < jobs.length; n++) expect(jobs[n]?.parentJobId).toBe(jobs[n - 1]?.id)
    expect(jobs[0]?.id).toBe(first)
  })

  it('a job that hits a limit is not retried', async () => {
    const runs = vi.fn()
    const { runner } = setup(
      [
        job('parent', async (ctx) => {
          runs()
          ctx.enqueue('a', child(1))
          ctx.enqueue('b', child(2))
        }),
      ],
      [job('child', async () => {})],
      { childLimits: { perJob: 1 } },
    )
    runner.enqueue('literature', 'parent', null)
    await runner.tick()
    expect(runs).toHaveBeenCalledTimes(1)
    expect(runner.list()[0]).toMatchObject({ status: 'failed', attempts: 1 })
  })
})

describe('ctx.enqueue after a cancel', () => {
  it('is refused once the job was cancelled, and stores nothing', async () => {
    let cancelled!: () => void
    const wasCancelled = new Promise<void>((resolve) => {
      cancelled = resolve
    })
    let refused: unknown
    let started!: () => void
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    const { runner } = setup(
      [
        job('parent', async (ctx) => {
          started()
          await wasCancelled
          try {
            ctx.enqueue('late', child(1))
          } catch (e) {
            refused = e
          }
        }),
      ],
      [job('child', async () => {})],
    )
    const parent = runner.enqueue('literature', 'parent', null)
    const ticking = runner.tick()
    await running
    runner.cancel(parent)
    cancelled()
    await ticking
    // The handler kept running after its run ended, so its context is closed.
    await vi.waitFor(() => expect(refused).toBeInstanceOf(Error))
    expect(runner.list()).toEqual([expect.objectContaining({ id: parent, status: 'cancelled' })])
  })
})

describe('the job context', () => {
  it('has folders, settings and source keys, and announces changed data', async () => {
    let settings: { unpaywallEmail?: string } = {}
    const seen: unknown[] = []
    const { runner, dir, events } = setup(
      [
        job('look', async (ctx) => {
          seen.push(ctx.projectDir, ctx.dataDir, ctx.settings, ctx.secret('core'))
          settings = { unpaywallEmail: 'new@b.example' }
          seen.push(ctx.settings)
          ctx.dataChanged('papers')
          ctx.dataChanged()
        }),
      ],
      [],
      { host: { dataDir: '/data', settings: () => settings, secret: (id) => `${id}-key` } },
    )
    runner.enqueue('literature', 'look', null)
    await runner.tick()
    expect(seen).toEqual([dir, '/data', {}, 'core-key', { unpaywallEmail: 'new@b.example' }])
    expect(events.filter((e) => e.type === 'data')).toEqual([
      { type: 'data', module: 'literature', topic: 'papers' },
      { type: 'data', module: 'literature' },
    ])
  })

  it('is a ToolContext, so a handler can use its module’s tools', async () => {
    const { runner } = setup([
      job('tools', async (ctx) => {
        const module: FeatureModule = {
          id: 'literature',
          tablePrefix: 'lit_',
          jobs: [],
          tools: (t) => {
            t.step()
            if (t.signal.aborted || t.projectDir === '' || !t.models) throw new Error('missing')
            return {}
          },
        }
        module.tools?.(ctx)
      }),
    ])
    runner.enqueue('literature', 'tools', null)
    await runner.tick()
    expect(runner.list()[0]).toMatchObject({ status: 'succeeded', steps: 1 })
  })

  it('what a handler reports or saves goes through `scrub`', async () => {
    const { runner, project, events } = setup(
      [
        job('leaky', async (ctx) => {
          ctx.progress('get https://x.example/?key=SOURCEKEY', { url: 'SOURCEKEY' })
          ctx.checkpoint({ url: 'SOURCEKEY' })
          ctx.audit({
            actor: 'system',
            action: 'search',
            model: null,
            promptHash: null,
            detail: { url: 'SOURCEKEY' },
          })
          ctx.enqueue('a', { module: 'writing', type: 'child', input: { url: 'SOURCEKEY' } })
          ctx.dataChanged('SOURCEKEY')
          ctx.approval('SOURCEKEY', 'generic', { url: 'SOURCEKEY' })
        }),
      ],
      [job('child', async () => {})],
      {
        scrub: <T>(v: T) => JSON.parse(JSON.stringify(v ?? null).replaceAll('SOURCEKEY', '***')),
      },
    )
    runner.enqueue('literature', 'leaky', null)
    await runner.tick()
    expect(runner.list().map((j) => j.status)).toEqual(['waiting_approval', 'succeeded'])
    const stored = ['core_jobs', 'core_audit', 'core_approvals'].map((t) =>
      project.sqlite.prepare(`select * from ${t}`).all(),
    )
    expect(JSON.stringify([events, stored])).not.toContain('SOURCEKEY')
    expect(JSON.stringify([events, stored])).toContain('***')
  })
})
