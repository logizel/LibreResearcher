import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FeatureModule, JobHandler, JobId } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createJobRunner, type JobRunner, openProject, type ProjectHandle } from '../src/index'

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

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** Jobs that wait until the test releases them, and a record of which ran at the same time. */
function gates() {
  const open = new Map<string, ReturnType<typeof deferred>>()
  const started: string[] = []
  const running = new Set<string>()
  let most = 0
  const startedSignals: (() => void)[] = []
  const gate = (label: string) => {
    let d = open.get(label)
    if (!d) {
      d = deferred()
      open.set(label, d)
    }
    return d
  }
  const handler: JobHandler<{ label: string }> = {
    type: 'gated',
    input: z.object({ label: z.string() }),
    async run(ctx, { label }) {
      started.push(label)
      running.add(label)
      most = Math.max(most, running.size)
      for (const s of startedSignals.splice(0)) s()
      try {
        await Promise.race([
          gate(label).promise,
          new Promise((_r, reject) => {
            ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true })
          }),
        ])
      } finally {
        running.delete(label)
      }
    },
  }
  /** Resolves once `n` jobs have started in all. */
  async function startedCount(n: number): Promise<void> {
    while (started.length < n) {
      await new Promise<void>((resolve) => startedSignals.push(resolve))
    }
  }
  return {
    handler,
    started,
    running,
    most: () => most,
    release: (label: string) => gate(label).resolve(),
    startedCount,
  }
}

function setup(
  // biome-ignore lint/suspicious/noExplicitAny: handlers have different input types
  jobs: JobHandler<any>[],
  concurrency: () => number,
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-concurrency-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [])
  handles.push(project)
  const module: FeatureModule = { id: 'literature', tablePrefix: 'lit_', jobs }
  let clock = 1_000
  const runner = createJobRunner({
    project,
    modules: [module],
    ports: createFakePorts(),
    models: { forAgent: () => [] },
    emit: () => {},
    sleep: async () => {},
    now: () => clock++,
    concurrency,
  })
  return { runner, project }
}

const statusOf = (runner: JobRunner, id: JobId) => runner.list().find((j) => j.id === id)?.status

describe('job runner with several jobs at once', () => {
  it('runs up to the limit at the same time, oldest first, and never more', async () => {
    const g = gates()
    const { runner } = setup([g.handler], () => 2)
    for (const label of ['a', 'b', 'c', 'd']) runner.enqueue('literature', 'gated', { label })

    const ticking = runner.tick()
    await g.startedCount(2)
    expect(g.started).toEqual(['a', 'b'])

    g.release('b')
    await g.startedCount(3)
    expect(g.started).toEqual(['a', 'b', 'c'])
    for (const label of ['a', 'c', 'd']) g.release(label)
    await ticking

    expect(g.started).toEqual(['a', 'b', 'c', 'd'])
    expect(g.most()).toBe(2)
    expect(runner.list().every((j) => j.status === 'succeeded')).toBe(true)
  })

  it('with a limit of 1 runs one job at a time', async () => {
    const g = gates()
    const { runner } = setup([g.handler], () => 1)
    for (const label of ['a', 'b', 'c']) {
      runner.enqueue('literature', 'gated', { label })
      g.release(label)
    }
    await runner.tick()
    expect(g.started).toEqual(['a', 'b', 'c'])
    expect(g.most()).toBe(1)
  })

  it('a tick while jobs run starts a new job at once, if there is room', async () => {
    const g = gates()
    const { runner } = setup([g.handler], () => 3)
    runner.enqueue('literature', 'gated', { label: 'long' })
    const ticking = runner.tick()
    await g.startedCount(1)

    runner.enqueue('literature', 'gated', { label: 'new' })
    const again = runner.tick()
    expect(again).toBe(ticking)
    await g.startedCount(2)
    expect([...g.running].sort()).toEqual(['long', 'new'])

    g.release('long')
    g.release('new')
    await ticking
  })

  it('a job that a running job starts begins at once, if there is room', async () => {
    const g = gates()
    const parent: JobHandler<null> = {
      type: 'parent',
      input: z.null(),
      async run(ctx) {
        ctx.enqueue('child', { module: 'literature', type: 'gated', input: { label: 'child' } })
        await g.startedCount(1)
        expect([...g.running]).toEqual(['child'])
        g.release('child')
      },
    }
    const { runner } = setup([g.handler, parent], () => 2)
    const id = runner.enqueue('literature', 'parent', null)
    await runner.tick()
    expect(statusOf(runner, id)).toBe('succeeded')
    expect(runner.list().every((j) => j.status === 'succeeded')).toBe(true)
  })

  it('a job waiting for an approval frees its place', async () => {
    const g = gates()
    const ask: JobHandler<null> = {
      type: 'ask',
      input: z.null(),
      async run(ctx) {
        ctx.approval('confirm', 'generic', {})
      },
    }
    const { runner } = setup([g.handler, ask], () => 1)
    const asking = runner.enqueue('literature', 'ask', null)
    runner.enqueue('literature', 'gated', { label: 'next' })
    g.release('next')
    await runner.tick()
    expect(statusOf(runner, asking)).toBe('waiting_approval')
    expect(g.started).toEqual(['next'])
  })

  it('cancelling one job leaves the others running', async () => {
    const g = gates()
    const { runner } = setup([g.handler], () => 2)
    const a = runner.enqueue('literature', 'gated', { label: 'a' })
    const b = runner.enqueue('literature', 'gated', { label: 'b' })
    const ticking = runner.tick()
    await g.startedCount(2)

    runner.cancel(a)
    expect(statusOf(runner, a)).toBe('cancelled')
    expect(statusOf(runner, b)).toBe('running')
    g.release('b')
    await ticking
    expect(statusOf(runner, a)).toBe('cancelled')
    expect(statusOf(runner, b)).toBe('succeeded')
  })

  it('a failing job leaves the others alone', async () => {
    const g = gates()
    const breaks: JobHandler<null> = {
      type: 'breaks',
      input: z.null(),
      limits: { maxAttempts: 1 },
      async run() {
        throw new Error('broken')
      },
    }
    const { runner } = setup([g.handler, breaks], () => 2)
    const ok = runner.enqueue('literature', 'gated', { label: 'ok' })
    const bad = runner.enqueue('literature', 'breaks', null)
    const ticking = runner.tick()
    await g.startedCount(1)
    g.release('ok')
    await ticking
    expect(runner.list().find((j) => j.id === bad)).toMatchObject({
      status: 'failed',
      error: 'broken',
    })
    expect(statusOf(runner, ok)).toBe('succeeded')
  })

  it('stop interrupts every running job, and each goes back to queued', async () => {
    const g = gates()
    const { runner } = setup([g.handler], () => 3)
    const ids = ['a', 'b', 'c'].map((label) => runner.enqueue('literature', 'gated', { label }))
    const ticking = runner.tick()
    await g.startedCount(3)
    await runner.stop()
    await ticking
    expect(g.running.size).toBe(0)
    for (const id of ids) {
      expect(runner.list().find((j) => j.id === id)).toMatchObject({
        status: 'queued',
        attempts: 1,
      })
    }
  })

  it('a raised limit counts for the next job, without stopping running ones', async () => {
    const g = gates()
    let limit = 1
    const { runner } = setup([g.handler], () => limit)
    for (const label of ['a', 'b', 'c']) runner.enqueue('literature', 'gated', { label })
    const ticking = runner.tick()
    await g.startedCount(1)

    limit = 3
    void runner.tick()
    await g.startedCount(3)
    expect([...g.running].sort()).toEqual(['a', 'b', 'c'])

    limit = 1
    for (const label of ['a', 'b', 'c']) g.release(label)
    await ticking
    expect(runner.list().every((j) => j.status === 'succeeded')).toBe(true)
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('bad setting')
      },
    ],
    ['is not a number', () => Number.NaN],
    ['is zero', () => 0],
    ['is negative', () => -2],
  ])('a limit that %s counts as 1', async (_name, concurrency) => {
    const g = gates()
    const { runner } = setup([g.handler], concurrency)
    for (const label of ['a', 'b']) {
      runner.enqueue('literature', 'gated', { label })
      g.release(label)
    }
    await runner.tick()
    expect(g.most()).toBe(1)
    expect(runner.list().every((j) => j.status === 'succeeded')).toBe(true)
  })
})
