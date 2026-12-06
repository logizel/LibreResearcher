import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FeatureModule, QueryContext, QueryHandler } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  createQueryRunner,
  listAudit,
  openProject,
  type ProjectHandle,
  type QueryRunnerOptions,
} from '../src/index'

const tmpDirs: string[] = []
const handles: ProjectHandle[] = []
afterEach(() => {
  vi.useRealTimers()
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

// biome-ignore lint/suspicious/noExplicitAny: queries have different input types
type Queries = Record<string, QueryHandler<any>>

function setup(queries: Queries, extra: Partial<QueryRunnerOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-queries-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [])
  handles.push(project)
  project.sqlite.exec('create table lit_notes (id integer primary key, text text not null)')
  const module: FeatureModule = { id: 'literature', tablePrefix: 'lit_', jobs: [], queries }
  const changed: unknown[] = []
  const runner = createQueryRunner({
    project,
    modules: [module],
    ports: createFakePorts(),
    models: { forAgent: () => [] },
    emit: (e) => changed.push(e),
    ...extra,
  })
  return { dir, project, runner, changed }
}

const query = <I>(
  input: z.ZodType<I>,
  run: (ctx: QueryContext, input: I) => unknown,
  maxMs?: number,
): QueryHandler<I> => ({ input, run, ...(maxMs === undefined ? {} : { maxMs }) })

/** Runs until it is aborted. Ignores its signal if `deaf`. */
const hanging = (signals: AbortSignal[], opts: { maxMs?: number; deaf?: boolean } = {}) =>
  query(
    z.unknown(),
    (ctx) => {
      signals.push(ctx.signal)
      return new Promise((_resolve, reject) => {
        if (!opts.deaf) ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason))
      })
    },
    opts.maxMs,
  )

describe('query runner', () => {
  it('writes to and reads from the module’s own table, and reports the change', async () => {
    const { runner, changed } = setup({
      add: query(z.object({ text: z.string() }), (ctx, { text }) => {
        const result = ctx.db.run(`insert into lit_notes (text) values ('${text}')`)
        ctx.dataChanged('notes')
        return result.changes
      }),
      list: query(z.undefined(), (ctx) => ctx.db.all('select text from lit_notes')),
    })
    expect(await runner.call('literature', 'add', { text: 'a' })).toBe(1)
    expect(await runner.call('literature', 'list', undefined)).toEqual([{ text: 'a' }])
    expect(changed).toEqual([{ type: 'data', module: 'literature', topic: 'notes' }])
  })

  it('gives the query its context', async () => {
    const seen: Record<string, unknown> = {}
    const settings = { unpaywallEmail: 'a@b.example' }
    const { runner, dir } = setup(
      {
        look: query(z.unknown(), async (ctx) => {
          Object.assign(seen, {
            projectDir: ctx.projectDir,
            dataDir: ctx.dataDir,
            settings: ctx.settings,
            core: ctx.secret('core'),
            papers: (await ctx.ports.papers.listPapers()).length,
            models: ctx.models.forAgent('planner'),
            file: await ctx.readFile('pdfs/a.txt'),
          })
        }),
      },
      { host: { dataDir: '/data', settings: () => settings, secret: (id) => `${id}-key` } },
    )
    fs.writeFileSync(path.join(dir, 'pdfs', 'a.txt'), 'hi')
    await runner.call('literature', 'look', null)
    expect(seen).toMatchObject({
      projectDir: dir,
      dataDir: '/data',
      settings,
      core: 'core-key',
      papers: 3,
      models: [],
      file: new Uint8Array([104, 105]),
    })
  })

  it('a query cannot read files outside the project', async () => {
    const { runner } = setup({
      steal: query(z.string(), (ctx, file) => ctx.readFile(file)),
    })
    await expect(runner.call('literature', 'steal', '../../etc/hostname')).rejects.toThrow(
      /inside the project folder/,
    )
  })

  it('audits with the module filled in', async () => {
    const { runner, project } = setup({
      mark: query(z.unknown(), (ctx) =>
        ctx.audit({
          actor: 'researcher',
          action: 'note.kept',
          model: null,
          promptHash: null,
          detail: { n: 1 },
        }),
      ),
    })
    await runner.call('literature', 'mark', null)
    expect(listAudit(project.db)).toEqual([
      expect.objectContaining({ module: 'literature', jobId: null, action: 'note.kept' }),
    ])
  })

  it('validates the input before the query runs', async () => {
    const run = vi.fn()
    const { runner } = setup({ add: query(z.object({ text: z.string() }), run) })
    await expect(runner.call('literature', 'add', { text: 1 })).rejects.toThrow(
      /literature.*add.*text/s,
    )
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    ['literature', 'nope', /literature.*no query.*nope/i],
    ['literature', 'toString', /no query/i],
    ['literature', '__proto__', /no query/i],
    ['ideas', 'list', /unknown module "ideas"/i],
    ['constructor', 'list', /unknown module/i],
  ])('%s / %s is a clear error', async (module, name, message) => {
    const { runner } = setup({ list: query(z.unknown(), () => 1) })
    await expect(runner.call(module as 'ideas', name, null)).rejects.toThrow(message)
  })

  it('a query that throws, at once or later, rejects the call', async () => {
    const { runner } = setup({
      now: query(z.unknown(), () => {
        throw new Error('now')
      }),
      later: query(z.unknown(), async () => {
        throw new Error('later')
      }),
    })
    await expect(runner.call('literature', 'now', null)).rejects.toThrow('now')
    await expect(runner.call('literature', 'later', null)).rejects.toThrow('later')
  })

  it('stops a query at its time limit, also when it ignores its signal', async () => {
    const signals: AbortSignal[] = []
    const { runner } = setup({ slow: hanging(signals, { maxMs: 20, deaf: true }) })
    await expect(runner.call('literature', 'slow', null)).rejects.toThrow(/20 ms/)
    expect(signals[0]?.aborted).toBe(true)
  })

  it('the default time limit is 30 seconds', async () => {
    vi.useFakeTimers()
    const { runner } = setup({ slow: hanging([]) })
    const call = runner.call('literature', 'slow', null)
    const result = expect(call).rejects.toThrow(/30000 ms/)
    await vi.advanceTimersByTimeAsync(29_999)
    await vi.advanceTimersByTimeAsync(1)
    await result
  })

  // setTimeout fires at once for a wait above 2^31 - 1 ms, which made such queries fail at once.
  it.each([Number.POSITIVE_INFINITY, 2 ** 31, 30 * 24 * 60 * 60_000])(
    'a time limit too long for a timer (%d ms) means no limit',
    async (maxMs) => {
      const { runner } = setup({
        slow: query(
          z.unknown(),
          () => new Promise((resolve) => setTimeout(() => resolve('done'), 20)),
          maxMs,
        ),
      })
      await expect(runner.call('literature', 'slow', null)).resolves.toBe('done')
    },
  )

  it('the longest limit a timer can wait still stops the query', async () => {
    vi.useFakeTimers()
    const maxMs = 2 ** 31 - 1
    const { runner } = setup({ slow: hanging([], { maxMs }) })
    const result = expect(runner.call('literature', 'slow', null)).rejects.toThrow(
      new RegExp(`${maxMs} ms`),
    )
    await vi.advanceTimersByTimeAsync(maxMs)
    await result
  })

  it('stop aborts and settles every call, and refuses new ones', async () => {
    const signals: AbortSignal[] = []
    const { runner } = setup(
      { polite: hanging(signals), deaf: hanging(signals, { deaf: true }) },
      { stopWaitMs: 30 },
    )
    const calls = [
      runner.call('literature', 'polite', null),
      runner.call('literature', 'deaf', null),
    ]
    const settled = Promise.allSettled(calls)
    await runner.stop()
    const results = await settled
    for (const r of results) {
      expect(r).toMatchObject({ status: 'rejected', reason: { message: /project was closed/ } })
    }
    expect(signals.every((s) => s.aborted)).toBe(true)
    await expect(runner.call('literature', 'polite', null)).rejects.toThrow(/project was closed/)
  })

  it('stop waits for a query that is still cleaning up', async () => {
    let finished = false
    const { runner } = setup({
      careful: query(
        z.unknown(),
        (ctx) =>
          new Promise<void>((resolve) => {
            ctx.signal.addEventListener('abort', () =>
              setTimeout(() => {
                finished = true
                resolve()
              }, 20),
            )
          }),
      ),
    })
    void runner.call('literature', 'careful', null).catch(() => {})
    await runner.stop()
    expect(finished).toBe(true)
  })

  it('after its call has ended, a query can no longer audit or announce changes', async () => {
    let kept: QueryContext | undefined
    const { runner } = setup({
      keep: query(z.unknown(), (ctx) => {
        kept = ctx
      }),
    })
    await runner.call('literature', 'keep', null)
    expect(() => kept?.dataChanged()).toThrow(/ended/)
    expect(() =>
      kept?.audit({
        actor: 'system',
        action: 'x',
        model: null,
        promptHash: null,
        detail: null,
      }),
    ).toThrow(/ended/)
  })

  it('a listener that throws does not break the query', async () => {
    const { runner } = setup(
      { poke: query(z.unknown(), (ctx) => ctx.dataChanged()) },
      {
        emit: () => {
          throw new Error('listener')
        },
      },
    )
    await expect(runner.call('literature', 'poke', null)).resolves.toBeUndefined()
  })
})
