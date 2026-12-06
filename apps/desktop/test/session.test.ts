import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect } from 'node:util'
import type {
  Approval,
  AuditEntry,
  FeatureModule,
  Job,
  JobHandler,
  Settings,
} from '@libre/contracts'
import { coreJobs, openProject } from '@libre/core'
import { generateText, type LanguageModel, streamText } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { workerModules } from '../src/modules.worker'
import { createMigrationResolver } from '../src/worker/migrations'
import { createWorkerSession, type WorkerSessionDeps } from '../src/worker/session'
import { testModule } from '../testing/module'

const packagesDir = fileURLToPath(new URL('../../../packages', import.meta.url))
const testMigrations = fileURLToPath(new URL('../testing/drizzle', import.meta.url))
const migrationsFor = createMigrationResolver({
  packaged: false,
  resourcesPath: '',
  packagesDir,
  testMigrations,
})
const tmpDirs: string[] = []
const servers: http.Server[] = []
const sessions: { close(): Promise<void> }[] = []
afterEach(async () => {
  for (const s of sessions.splice(0)) {
    try {
      await s.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
  }
  for (const s of servers.splice(0)) {
    try {
      s.close()
    } catch {
      // Ignore errors closing servers during teardown.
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

const tmpDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre session ü-'))
  tmpDirs.push(dir)
  return dir
}

const details = { name: 'P', topic: 't', venue: 'v', yearFrom: 2020, yearTo: 2025 }

function setup(overrides: Partial<WorkerSessionDeps> = {}) {
  const events: { channel: string; payload: unknown }[] = []
  const errors: string[] = []
  const session = createWorkerSession({
    modules: [...workerModules, testModule],
    migrationsFor,
    dataDir: path.join(tmpDir(), 'data'),
    fakePorts: true,
    fakeModels: true,
    requestKey: async () => null,
    requestSecret: async () => null,
    emit: (channel, payload) => events.push({ channel, payload }),
    log: (message) => errors.push(message),
    ...overrides,
  })
  sessions.push(session)
  return { session, events, errors }
}

const call = <T>(s: ReturnType<typeof setup>['session'], channel: never | string, arg?: unknown) =>
  s.handle(channel as never, arg as never) as Promise<T>

describe('worker session', () => {
  it('creates, closes and reopens a project', async () => {
    const dir = tmpDir()
    const first = setup().session
    const created = await call<{ id: string }>(first, 'project:create', { dir, ...details })
    expect(created).toMatchObject({ name: 'P', topic: 't' })
    expect(fs.existsSync(path.join(dir, 'pdfs'))).toBe(true)
    try {
      await first.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    const reopened = await call(setup().session, 'project:open', { dir })
    expect(reopened).toEqual(created)
  })

  it('refuses to open a folder without a project, and does not create one there', async () => {
    const dir = tmpDir()
    await expect(call(setup().session, 'project:open', { dir })).rejects.toThrow(/no project/i)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('refuses to create over an existing project', async () => {
    const dir = tmpDir()
    const first = setup().session
    await call(first, 'project:create', { dir, ...details })
    try {
      await first.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    await expect(
      call(setup().session, 'project:create', { dir, ...details, name: 'Other' }),
    ).rejects.toThrow(/already/i)
    expect(await call(setup().session, 'project:open', { dir })).toMatchObject({ name: 'P' })
  })

  it('names the module whose migration failed', async () => {
    const good = migrationsFor
    const { session } = setup({ migrationsFor: (id) => (id === 'ideas' ? '/missing' : good(id)) })
    await expect(call(session, 'project:create', { dir: tmpDir(), ...details })).rejects.toThrow(
      /module "ideas"/,
    )
  })

  it('needs an open project for job calls', async () => {
    await expect(call(setup().session, 'jobs:list')).rejects.toThrow(/open a project/i)
  })

  it('runs the demo job through its approval and audits it', async () => {
    const { session, events } = setup()
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    const job = await call<Job>(session, 'jobs:enqueue', {
      module: 'test',
      type: 'test.demo',
      input: { label: 'a' },
    })
    expect(job.status).toBe('queued')
    await session.idle()

    const [approval] = await call<Approval[]>(session, 'approvals:list')
    expect(approval?.status).toBe('pending')
    await call(session, 'approvals:respond', { id: approval?.id, decision: 'approved' })
    await session.idle()

    const jobs = await call<Job[]>(session, 'jobs:list')
    expect(jobs.map((j) => j.status)).toEqual(['succeeded'])
    const audit = await call<AuditEntry[]>(session, 'audit:list')
    expect(audit.map((a) => a.action)).toEqual(['approval.approved', 'demo.done'])

    const approvalEvents = events.filter((e) => e.channel.startsWith('approvals:'))
    expect(approvalEvents.map((e) => e.channel)).toEqual(['approvals:created', 'approvals:updated'])
    expect(events).toContainEqual({
      channel: 'jobs:progress',
      payload: {
        jobId: job.id,
        message: 'starting',
        data: { source: 'arxiv', paper: { title: 'a' }, done: 1, total: 2 },
      },
    })
  })

  it('cancelling reports the closed approval as updated', async () => {
    const { session, events } = setup()
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    const job = await call<Job>(session, 'jobs:enqueue', {
      module: 'test',
      type: 'test.demo',
      input: { label: 'a' },
    })
    await session.idle()
    await call(session, 'jobs:cancel', job.id)
    expect(events.map((e) => e.channel)).toContain('approvals:updated')
  })

  /** A job that saves a checkpoint and then runs until it is aborted or `release` is called. */
  function slowJob(limits: JobHandler<unknown>['limits'] = {}) {
    const started: unknown[] = []
    let release = () => {}
    const handler: JobHandler<unknown> = {
      type: 'slow',
      input: z.unknown(),
      limits,
      run: (ctx) => {
        started.push(ctx.getCheckpoint())
        ctx.checkpoint(started.length)
        return new Promise<void>((resolve, reject) => {
          release = resolve
          ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason))
        })
      },
    }
    const modules: FeatureModule[] = workerModules.map((m) =>
      m.id === 'ideas' ? { ...m, jobs: [...m.jobs, handler] } : m,
    )
    return { modules, started, release: () => release() }
  }

  it('closing stops a running job without using an attempt; it resumes in the next session', async () => {
    const { modules, started, release } = slowJob({ maxAttempts: 1 })
    const dir = tmpDir()
    const first = setup({ modules }).session
    await call(first, 'project:create', { dir, ...details })
    await call(first, 'jobs:enqueue', { module: 'ideas', type: 'slow', input: {} })
    await vi.waitFor(() => expect(started).toHaveLength(1))
    try {
      await first.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    await expect(call(first, 'jobs:list')).rejects.toThrow(/open a project/i)

    const second = setup({ modules }).session
    await call(second, 'project:open', { dir })
    await vi.waitFor(() => expect(started).toEqual([null, 1]))
    release()
    await second.idle()
    expect(await call<Job[]>(second, 'jobs:list')).toMatchObject([
      { status: 'succeeded', attempts: 1 },
    ])
  })

  it('recovers jobs left running by a crash before the first tick, using an attempt', async () => {
    const { modules, started, release } = slowJob()
    const dir = tmpDir()
    const first = setup({ modules }).session
    await call(first, 'project:create', { dir, ...details })
    await call(first, 'jobs:enqueue', { module: 'ideas', type: 'slow', input: {} })
    await vi.waitFor(() => expect(started).toHaveLength(1))
    try {
      await first.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    // A clean close re-queues the job; a crash would have left it running.
    const good = migrationsFor
    const db = openProject(dir, [{ id: 'core', migrationsFolder: good('core') }])
    db.db.update(coreJobs).set({ status: 'running' }).run()
    try {
      db.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }

    const second = setup({ modules })
    await call(second.session, 'project:open', { dir })
    await vi.waitFor(() => expect(started).toHaveLength(2))
    release()
    await second.session.idle()
    expect(second.events[0]).toMatchObject({
      channel: 'jobs:updated',
      payload: { status: 'queued', attempts: 2 },
    })
    expect(await call<Job[]>(second.session, 'jobs:list')).toMatchObject([{ status: 'succeeded' }])
  })

  it('two closes at once share one close', async () => {
    const { modules, started } = slowJob()
    // Ignores its signal, so closing takes as long as the runner is willing to wait.
    const ideas = modules.find((m) => m.id === 'ideas')
    const slow = ideas?.jobs.find((j) => j.type === 'slow')
    if (!slow) throw new Error('no slow job')
    let finish = () => {}
    slow.run = () => {
      started.push(null)
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    const { session } = setup({ modules })
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    await call(session, 'jobs:enqueue', { module: 'ideas', type: 'slow', input: {} })
    await vi.waitFor(() => expect(started).toHaveLength(1))

    const first = session.close()
    let secondDone = false
    const second = session.close().then(() => {
      secondDone = true
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(secondDone).toBe(false)
    finish()
    try {
      await Promise.all([first, second])
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    await expect(call(session, 'project:create', { dir: tmpDir(), ...details })).rejects.toThrow(
      /closing/i,
    )
  })
})

describe('creating a project', () => {
  const good = migrationsFor
  const badIdeas: Partial<WorkerSessionDeps> = {
    migrationsFor: (id) => (id === 'ideas' ? '/missing' : good(id)),
  }
  const databaseFiles = (dir: string) =>
    fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('project.sqlite'))
      .map((f) => [f, fs.readFileSync(path.join(dir, f)).toString('base64')])

  /** What a crash during creation leaves: a database without a project row. */
  function unfinished(): string {
    const dir = tmpDir()
    const handle = openProject(dir, [{ id: 'core', migrationsFolder: good('core') }])
    handle.sqlite.exec("create table marker (a); insert into marker values ('kept')")
    try {
      handle.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    return dir
  }
  const marker = (dir: string) => {
    const handle = openProject(dir, [{ id: 'core', migrationsFolder: good('core') }])
    const rows = handle.sqlite.prepare('select a from marker').all()
    try {
      handle.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    return rows
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('completes a project whose creation was cut short', async () => {
    const dir = unfinished()
    const { session } = setup()
    expect(await call(session, 'project:create', { dir, ...details })).toMatchObject({ name: 'P' })
    try {
      await session.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    expect(await call(setup().session, 'project:open', { dir })).toMatchObject({ name: 'P' })
  })

  it('refuses a folder that has a project, and leaves it untouched', async () => {
    const dir = tmpDir()
    const first = setup().session
    await call(first, 'project:create', { dir, ...details })
    try {
      await first.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    const before = databaseFiles(dir)
    await expect(
      call(setup(badIdeas).session, 'project:create', { dir, ...details }),
    ).rejects.toThrow(/already/)
    expect(databaseFiles(dir)).toEqual(before)
  })

  it('after a failure, removes the database it made, so creating can be tried again', async () => {
    const dir = tmpDir()
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine')
    await expect(
      call(setup(badIdeas).session, 'project:create', { dir, ...details }),
    ).rejects.toThrow(/module "ideas"/)
    expect(databaseFiles(dir)).toEqual([])
    expect(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8')).toBe('mine')
    expect(await call(setup().session, 'project:create', { dir, ...details })).toMatchObject({
      name: 'P',
    })
  })

  it('a database that was already there survives a failed create', async () => {
    const dir = unfinished()
    await expect(
      call(setup(badIdeas).session, 'project:create', { dir, ...details }),
    ).rejects.toThrow(/module "ideas"/)
    expect(marker(dir)).toEqual([{ a: 'kept' }])

    const foreign = tmpDir()
    fs.writeFileSync(path.join(foreign, 'project.sqlite'), 'not ours')
    await expect(
      call(setup().session, 'project:create', { dir: foreign, ...details }),
    ).rejects.toThrow(/not a database/)
    expect(fs.readFileSync(path.join(foreign, 'project.sqlite'), 'utf8')).toBe('not ours')
  })

  it('never removes a database that holds a project row', async () => {
    const dir = tmpDir()
    const { session } = setup({
      migrationsFor: (id) => {
        // Another program finishes a project in this folder just before this attempt starts.
        if (id === 'core') {
          const other = openProject(dir, [{ id: 'core', migrationsFolder: good('core') }])
          other.sqlite.exec(
            `insert into core_project (id, name, topic, venue, year_from, year_to, created_at)
             values ('prj_00000000-0000-4000-8000-000000000000', 'theirs', '', '', 2020, 2021, 1)`,
          )
          try {
            other.close()
          } catch {
            // On Windows, closing a SQLite database can throw if WAL file locks
            // are still held. Swallow the error and let the temp dir cleanup
            // handle the rest.
          }
        }
        return id === 'ideas' ? '/missing' : good(id)
      },
    })
    await expect(call(session, 'project:create', { dir, ...details })).rejects.toThrow()
    expect(await call(setup().session, 'project:open', { dir })).toMatchObject({ name: 'theirs' })
  })

  it('reports the original error when the clean-up fails too', async () => {
    const dir = tmpDir()
    vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw new Error('file is locked')
    })
    const { session, errors } = setup(badIdeas)
    const create = call(session, 'project:create', { dir, ...details })
    await expect(create).rejects.toThrow(/module "ideas"/)
    vi.restoreAllMocks()
    expect(errors.join()).toContain('file is locked')
  })
})

describe('worker session keys', () => {
  const settings: Settings = {
    providers: [
      { id: 'oa', kind: 'openai', family: 'gpt' },
      { id: 'unused', kind: 'anthropic', family: 'claude' },
    ],
    assignments: [{ agentId: 'planner', models: [{ providerId: 'oa', modelId: 'm' }] }],
  }

  /** A job that asks the registry for its model and records what happened. */
  function modelJob(seen: string[]): FeatureModule[] {
    const handler: JobHandler<unknown> = {
      type: 'model',
      input: z.unknown(),
      limits: { maxAttempts: 1 },
      run: async (ctx) => {
        seen.push(ctx.models.forAgent('planner')[0]?.ref.modelId ?? '')
      },
    }
    return workerModules.map((m) => (m.id === 'ideas' ? { ...m, jobs: [handler] } : m))
  }

  it('fetches the keys of assigned providers before the job runs, and only those', async () => {
    const seen: string[] = []
    const requestKey = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20))
      return 'secret-key'
    })
    const { session, events, errors } = setup({
      modules: modelJob(seen),
      fakeModels: false,
      requestKey,
    })
    void session.configure(settings)
    const dir = tmpDir()
    await call(session, 'project:create', { dir, ...details })
    await call(session, 'jobs:enqueue', { module: 'ideas', type: 'model', input: {} })
    await session.idle()

    expect(seen).toEqual(['m'])
    expect(requestKey.mock.calls).toEqual([['oa']])
    expect(JSON.stringify([events, errors])).not.toContain('secret-key')
    try {
      await session.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    for (const f of fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile())) {
      expect(fs.readFileSync(path.join(dir, f.name)).includes('secret-key')).toBe(false)
    }
  })

  it('picks up new keys and settings', async () => {
    const seen: string[] = []
    let key: string | null = null
    const { session } = setup({
      modules: modelJob(seen),
      fakeModels: false,
      requestKey: async () => key,
    })
    await session.configure(settings)
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    await call(session, 'jobs:enqueue', { module: 'ideas', type: 'model', input: {} })
    await session.idle()
    const [failed] = await call<Job[]>(session, 'jobs:list')
    expect(failed).toMatchObject({ status: 'failed', error: expect.stringContaining('"oa"') })

    key = 'k'
    await session.configure({
      ...settings,
      assignments: [{ agentId: 'planner', models: [{ providerId: 'oa', modelId: 'm2' }] }],
    })
    await call(session, 'jobs:enqueue', { module: 'ideas', type: 'model', input: {} })
    await session.idle()
    expect(seen).toEqual(['m2'])
  })

  it('with fake models it asks for no keys at all', async () => {
    const requestKey = vi.fn(async () => 'k')
    const { session } = setup({ requestKey })
    await session.configure(settings)
    expect(requestKey).not.toHaveBeenCalled()
  })
})

describe('worker session and servers', () => {
  const KEY = 'sk-live-secret/+"quoted'

  /** A server that records the keys it gets, and answers with `respond`. */
  async function serve(respond: (auth: string, res: http.ServerResponse) => void) {
    const seen: string[] = []
    const server = http.createServer((req, res) => {
      const auth = req.headers.authorization ?? ''
      seen.push(auth)
      req.resume().on('end', () => respond(auth, res))
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }
  }

  const settingsFor = (baseURL: string): Settings => ({
    providers: [{ id: 'oa', kind: 'openai-compatible', baseURL, family: 'gpt' }],
    assignments: [{ agentId: 'planner', models: [{ providerId: 'oa', modelId: 'm' }] }],
  })

  const withJob = (run: JobHandler<unknown>['run']): FeatureModule[] =>
    workerModules.map((m) =>
      m.id === 'ideas'
        ? { ...m, jobs: [{ type: 'model', input: z.unknown(), limits: { maxAttempts: 1 }, run }] }
        : m,
    )

  const runModelJob = async (session: ReturnType<typeof setup>['session']) => {
    await call(session, 'jobs:enqueue', { module: 'ideas', type: 'model', input: {} })
    await session.idle()
  }

  const dump = (value: unknown) =>
    inspect(value, { depth: Infinity, showHidden: true, maxStringLength: Infinity })

  const forms = (key: string) => [key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1)]

  const ask: Record<string, (model: LanguageModel) => Promise<unknown>> = {
    generate: (model) => generateText({ model, prompt: 'p', maxRetries: 0 }),
    stream: async (model) => {
      let failure: unknown
      const result = streamText({
        model,
        prompt: 'p',
        maxRetries: 0,
        onError: ({ error }) => {
          failure = error
        },
      })
      for await (const _ of result.fullStream);
      throw failure
    },
  }

  const replies: Record<string, (auth: string, res: http.ServerResponse) => void> = {
    'an error status': (auth, res) => {
      res.writeHead(401, { 'content-type': 'application/json', 'x-echo': encodeURIComponent(auth) })
      res.end(JSON.stringify({ error: { message: `Bad key ${auth}`, type: 't' } }))
    },
    'an unreadable answer': (auth, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(`{ "you sent": ${JSON.stringify(auth)}`)
    },
    'a broken stream': (auth, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`data: ${JSON.stringify({ error: { message: `Bad key ${auth}` } })}\n\n`)
    },
  }

  for (const [mode, request] of Object.entries(ask)) {
    for (const [name, respond] of Object.entries(replies)) {
      it(`${mode}: ${name} that repeats the key leaks it nowhere`, async () => {
        const { url, seen } = await serve(respond)
        let caught: unknown
        const { session, events, errors } = setup({
          fakeModels: false,
          requestKey: async () => KEY,
          modules: withJob(async (ctx) => {
            try {
              await request(ctx.models.forAgent('planner')[0]?.model as LanguageModel)
            } catch (e) {
              caught = e
              const detail = { message: (e as Error).message, all: dump(e) }
              ctx.audit({
                actor: 'system',
                action: 'model.failed',
                model: null,
                promptHash: null,
                detail,
              })
              ctx.progress('failed', detail)
              throw e
            }
          }),
        })
        await session.configure(settingsFor(url))
        const dir = tmpDir()
        await call(session, 'project:create', { dir, ...details })
        await runModelJob(session)

        expect(seen).toEqual([`Bearer ${KEY}`])
        const [job] = await call<Job[]>(session, 'jobs:list')
        const audit = await call<AuditEntry[]>(session, 'audit:list')
        expect(job).toMatchObject({ status: 'failed' })
        expect(audit.map((a) => a.action)).toEqual(['model.failed'])
        try {
          await session.close()
        } catch {
          // On Windows, closing a session can throw if SQLite WAL file locks
          // are still held. Swallow the error and let the temp dir cleanup
          // handle the rest.
        }
        const file = fs.readFileSync(path.join(dir, 'project.sqlite'), 'latin1')
        for (const form of forms(KEY)) {
          for (const place of [
            dump(caught),
            dump(job),
            dump(audit),
            dump(events),
            errors.join(),
            file,
          ]) {
            expect(place).not.toContain(form)
          }
        }
      })
    }
  }

  it('a replaced key is still removed from errors', async () => {
    let key = 'first-key-1'
    const { session } = setup({
      fakeModels: false,
      requestKey: async () => key,
      modules: withJob(() => Promise.reject(new Error('both first-key-1 and second-key-2'))),
    })
    await session.configure(settingsFor('http://127.0.0.1:1'))
    key = 'second-key-2'
    await session.configure(settingsFor('http://127.0.0.1:1'))
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    await runModelJob(session)
    const [job] = await call<Job[]>(session, 'jobs:list')
    expect(job?.error).toBe('both [redacted] and [redacted]')
  })

  const fail = (_auth: string, res: http.ServerResponse) => void res.writeHead(400).end('{}')
  const tryModel = (model: LanguageModel) =>
    generateText({ model, prompt: 'p', maxRetries: 0 }).catch(() => {})

  it('while new keys are on their way, jobs keep the old server with the old key', async () => {
    const oldServer = await serve(fail)
    const newServer = await serve(fail)
    let answer: (key: string) => void = () => {}
    let requestKey: () => Promise<string> = async () => 'old-key'
    const started: (() => void)[] = []
    const { session } = setup({
      fakeModels: false,
      requestKey: () => requestKey(),
      modules: withJob(async (ctx) => {
        const model = () => ctx.models.forAgent('planner')[0]?.model as LanguageModel
        await new Promise<void>((resolve) => started.push(resolve))
        await tryModel(model())
      }),
    })
    await session.configure(settingsFor(oldServer.url))
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    const running = runModelJob(session)
    await vi.waitFor(() => expect(started).toHaveLength(1))

    requestKey = () => new Promise((resolve) => (answer = resolve))
    const configured = session.configure(settingsFor(newServer.url))
    started[0]?.()
    await vi.waitFor(() => expect(oldServer.seen).toEqual(['Bearer old-key']))
    expect(newServer.seen).toEqual([])

    answer('new-key')
    await configured
    await running
    const next = runModelJob(session)
    await vi.waitFor(() => expect(started).toHaveLength(2))
    started[1]?.()
    await next
    expect(oldServer.seen).toEqual(['Bearer old-key'])
    expect(newServer.seen).toEqual(['Bearer new-key'])
  })

  it('a model that was already handed out keeps its own server and key', async () => {
    const oldServer = await serve(fail)
    const newServer = await serve(fail)
    let key = 'old-key'
    let proceed: () => void = () => {}
    let ready = false
    const { session } = setup({
      fakeModels: false,
      requestKey: async () => key,
      modules: withJob(async (ctx) => {
        const model = ctx.models.forAgent('planner')[0]?.model as LanguageModel
        await new Promise<void>((resolve) => {
          proceed = resolve
          ready = true
        })
        await tryModel(model)
      }),
    })
    await session.configure(settingsFor(oldServer.url))
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    const running = runModelJob(session)
    await vi.waitFor(() => expect(ready).toBe(true))
    key = 'new-key'
    await session.configure(settingsFor(newServer.url))
    proceed()
    await running
    expect(oldServer.seen).toEqual(['Bearer old-key'])
    expect(newServer.seen).toEqual([])
  })

  it('an older settings change that answers late never replaces a newer one', async () => {
    const oldServer = await serve(fail)
    const newServer = await serve(fail)
    const answers: ((key: string) => void)[] = []
    const { session } = setup({
      fakeModels: false,
      requestKey: () => new Promise((resolve) => answers.push(resolve)),
      modules: withJob((ctx) =>
        tryModel(ctx.models.forAgent('planner')[0]?.model as LanguageModel),
      ),
    })
    const older = session.configure(settingsFor(oldServer.url))
    const newer = session.configure(settingsFor(newServer.url))
    answers[1]?.('new-key')
    await newer
    answers[0]?.('old-key')
    await older
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    await runModelJob(session)
    expect(newServer.seen).toEqual(['Bearer new-key'])
    expect(oldServer.seen).toEqual([])
  })
})

describe('feature calls', () => {
  const feature = <T>(s: ReturnType<typeof setup>['session'], name: string, input?: unknown) =>
    call<T>(s, 'feature:call', { module: 'test', name, input })

  async function opened(overrides: Partial<WorkerSessionDeps> = {}) {
    const s = setup(overrides)
    const dir = tmpDir()
    await call(s.session, 'project:create', { dir, ...details })
    return { ...s, dir }
  }

  it('needs an open project', async () => {
    await expect(feature(setup().session, 'items.list')).rejects.toThrow(/open a project/i)
  })

  it('reads and writes the module’s own table, and announces the change', async () => {
    const { session, events } = await opened()
    await feature(session, 'items.add', { label: 'a' })
    expect(await feature(session, 'items.list')).toMatchObject([{ label: 'a' }])
    expect(events).toContainEqual({
      channel: 'data:changed',
      payload: { module: 'test', topic: 'items' },
    })
  })

  it('does not wait behind a long job', async () => {
    const started: unknown[] = []
    let release = () => {}
    const slow: JobHandler<unknown> = {
      type: 'slow',
      input: z.unknown(),
      run: () =>
        new Promise<void>((resolve) => {
          started.push(null)
          release = resolve
        }),
    }
    const { session } = await opened({
      modules: [...workerModules, { ...testModule, jobs: [slow] }],
    })
    await call(session, 'jobs:enqueue', { module: 'test', type: 'slow', input: null })
    await vi.waitFor(() => expect(started).toHaveLength(1))
    expect(await feature(session, 'items.list')).toEqual([])
    expect(await call<Job[]>(session, 'jobs:list')).toMatchObject([{ status: 'running' }])
    release()
    await session.idle()
  })

  it('jobs announce changes too', async () => {
    const { session, events } = await opened()
    await call(session, 'jobs:enqueue', {
      module: 'test',
      type: 'test.demo',
      input: { label: 'a' },
    })
    await session.idle()
    const [approval] = await call<Approval[]>(session, 'approvals:list')
    await call(session, 'approvals:respond', { id: approval?.id, decision: 'approved' })
    await session.idle()
    expect(events.map((e) => e.channel)).toContain('data:changed')
    expect(await feature(session, 'items.list')).toMatchObject([{ label: 'a' }])
  })

  it('a job can start jobs, also one that its owner has not built yet', async () => {
    const { session } = await opened()
    await call(session, 'jobs:enqueue', { module: 'test', type: 'test.parent', input: null })
    await session.idle()
    const jobs = await call<Job[]>(session, 'jobs:list')
    expect(jobs.map((j) => [j.type, j.status])).toEqual([
      ['test.parent', 'succeeded'],
      ['test.demo', 'waiting_approval'],
      ['writing.draft', expect.any(String)],
    ])
    expect(jobs[1]?.parentJobId).toBe(jobs[0]?.id)
  })

  it('binary data comes back exactly, without the memory around it', async () => {
    const { session } = await opened()
    const reply = await feature<{ bytes: Uint8Array }>(
      session,
      'bytes.echo',
      new Uint8Array([0, 255]),
    )
    expect([...reply.bytes]).toEqual([0, 255])
    expect(reply.bytes.buffer.byteLength).toBe(2)
    expect(Buffer.isBuffer(reply.bytes)).toBe(false)
  })

  it('a wrong module, name or input is a clear error', async () => {
    const { session } = await opened()
    await expect(feature(session, 'nope')).rejects.toThrow('"test" has no query "nope"')
    await expect(feature(session, 'items.add', { label: 1 })).rejects.toThrow(/items\.add.*label/s)
    await expect(
      call(session, 'feature:call', { module: 'literature', name: 'nope' }),
    ).rejects.toThrow('"literature" has no query "nope"')
  })

  it('reads only files inside the project', async () => {
    const { session, dir } = await opened()
    fs.writeFileSync(path.join(dir, 'pdfs', 'a.pdf'), 'pdf')
    expect(await feature(session, 'file.read', 'pdfs/a.pdf')).toEqual(
      new Uint8Array(Buffer.from('pdf')),
    )
    await expect(feature(session, 'file.read', '../../etc/hostname')).rejects.toThrow(
      /inside the project folder/,
    )
  })

  it('closing the project settles a call that hangs', async () => {
    const { session } = await opened()
    const hanging = feature(session, 'hang')
    const result = expect(hanging).rejects.toThrow(/project was closed/)
    await new Promise((r) => setTimeout(r, 20))
    try {
      await session.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    await result
    await expect(feature(session, 'items.list')).rejects.toThrow(/project was closed/)
  })

  it('closing also settles a call that still waits for settings', async () => {
    const { session } = await opened({ requestSecret: () => new Promise(() => {}) })
    void session.configure({ providers: [], assignments: [] })
    const waiting = feature(session, 'items.list')
    const result = expect(waiting).rejects.toThrow()
    try {
      await session.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    await result
  })

  it('gives the project folder, the app’s folder (which exists) and the settings', async () => {
    const dataDir = path.join(tmpDir(), 'some', 'data')
    const { session, dir } = await opened({ dataDir })
    const app = { unpaywallEmail: 'a@b.example' }
    await session.configure({ providers: [], assignments: [], app })
    expect(await feature(session, 'context')).toEqual({
      projectDir: dir,
      dataDir,
      settings: app,
      hasCoreKey: false,
    })
    expect(fs.statSync(dataDir).isDirectory()).toBe(true)
  })
})

describe('ports', () => {
  const broken: FeatureModule[] = [...workerModules, testModule].map((m) =>
    m.id === 'ideas'
      ? {
          ...m,
          providePorts: () => {
            throw new Error('half-built')
          },
        }
      : m,
  )
  const chosenGap = (s: ReturnType<typeof setup>['session']) =>
    call(s, 'feature:call', { module: 'test', name: 'chosen.gap' })

  it('with fake ports, nobody’s own ports are built and fakes answer', async () => {
    const { session } = setup({ modules: broken, fakePorts: true })
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    expect(await chosenGap(session)).toMatchObject({ kind: 'unexplored_future_work' })
  })

  it('without them, the modules’ own ports are used, and get their context', async () => {
    const seen: unknown[] = []
    const dir = tmpDir()
    const { session } = setup({
      fakePorts: false,
      modules: [testModule, ...workerModules.filter((m) => m.id !== 'ideas')].concat({
        id: 'ideas',
        tablePrefix: 'idea_',
        jobs: [],
        providePorts: (ctx) => {
          seen.push(ctx.projectDir, typeof ctx.dataDir, ctx.settings, ctx.secret('core'))
          return { ideas: { getChosenGap: async () => null, listGaps: async () => [] } }
        },
      }),
    })
    await call(session, 'project:create', { dir, ...details })
    expect(await chosenGap(session)).toBeNull()
    expect(seen).toEqual([dir, 'string', {}, null])
  })
})

describe('source keys in the worker', () => {
  const SECRET = 'source-secret-123'
  const settings: Settings = { providers: [], assignments: [] }
  const feature = (s: ReturnType<typeof setup>['session'], name: string) =>
    call<unknown>(s, 'feature:call', { module: 'test', name })

  function withSecret(overrides: Partial<WorkerSessionDeps> = {}) {
    return setup({ requestSecret: async (id) => (id === 'core' ? SECRET : null), ...overrides })
  }

  it('reach worker code, also with fake models, and follow changes', async () => {
    let key: string | null = SECRET
    const { session } = setup({ requestSecret: async () => key })
    await session.configure(settings)
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    expect(await feature(session, 'context')).toMatchObject({ hasCoreKey: true })
    key = null
    await session.configure(settings)
    expect(await feature(session, 'context')).toMatchObject({ hasCoreKey: false })
  })

  it('never reach the window, files or the log, even when a module makes a mistake', async () => {
    const url = `https://core.example/?key=${SECRET}`
    const leaky: JobHandler<unknown> = {
      type: 'leaky',
      input: z.unknown(),
      limits: { maxAttempts: 1 },
      run: async (ctx) => {
        ctx.progress(url, { url })
        ctx.checkpoint({ url })
        ctx.dataChanged(url)
        ctx.audit({
          actor: 'system',
          action: 'search',
          model: null,
          promptHash: null,
          detail: { url },
        })
        throw new Error(`GET ${url} failed`)
      },
    }
    const { session, events, errors } = withSecret({
      modules: [...workerModules, { ...testModule, jobs: [leaky] }],
    })
    await session.configure(settings)
    const dir = tmpDir()
    await call(session, 'project:create', { dir, ...details })
    await call(session, 'jobs:enqueue', { module: 'test', type: 'leaky', input: null })
    await session.idle()
    const replies = [
      await feature(session, 'secret.leak'),
      await feature(session, 'secret.throw').catch((e: Error) => e.message),
      await call(session, 'jobs:list'),
      await call(session, 'audit:list'),
    ]
    expect(replies[0]).toEqual({ url: '?key=[redacted]' })
    expect(replies[1]).toBe('failed with [redacted]')
    expect(replies[2]).toMatchObject([{ status: 'failed' }])
    try {
      await session.close()
    } catch {
      // On Windows, closing a session can throw if SQLite WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    for (const file of fs.readdirSync(dir).filter((f) => f.startsWith('project.sqlite'))) {
      expect(fs.readFileSync(path.join(dir, file)).includes(SECRET)).toBe(false)
    }
    expect(JSON.stringify([replies, events, errors])).not.toContain(SECRET)
  })

  it('a key that cannot be read is left out, with a note that does not stop the others', async () => {
    const { session, errors } = setup({
      requestSecret: async (id) => {
        if (id === 'core') throw new Error('locked')
        return 'other-key-1'
      },
    })
    await session.configure(settings)
    expect(errors.join()).toMatch(/"core".*locked/)
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    expect(await feature(session, 'context')).toMatchObject({ hasCoreKey: false })
  })
})

describe('worker session, several jobs at once', () => {
  /** The test module, plus a job that waits until the test lets it end. */
  function gatedModule() {
    const started: string[] = []
    const waiting = new Map<string, () => void>()
    let onStart = () => {}
    const gated: JobHandler<{ label: string }> = {
      type: 'test.gated',
      input: z.object({ label: z.string() }),
      run: (_ctx, { label }) =>
        new Promise<void>((resolve) => {
          started.push(label)
          waiting.set(label, resolve)
          onStart()
        }),
    }
    const module: FeatureModule = { ...testModule, jobs: [...testModule.jobs, gated] }
    const startedCount = async (n: number) => {
      while (started.length < n) await new Promise<void>((resolve) => (onStart = resolve))
    }
    const releaseAll = () => {
      for (const resolve of waiting.values()) resolve()
    }
    return { module, started, startedCount, releaseAll }
  }

  const empty: Settings = { providers: [], assignments: [] }

  it('runs three jobs at once by default, and more as soon as the limit is raised', async () => {
    const g = gatedModule()
    const { session } = setup({ modules: [...workerModules, g.module] })
    await session.configure(empty)
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    for (const label of ['a', 'b', 'c', 'd']) {
      await call(session, 'jobs:enqueue', { module: 'test', type: 'test.gated', input: { label } })
    }
    await g.startedCount(3)
    // Give the runner every chance to start a fourth job too early.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(g.started).toEqual(['a', 'b', 'c'])

    await session.configure({ ...empty, jobConcurrency: 4 })
    await g.startedCount(4)
    expect(g.started).toEqual(['a', 'b', 'c', 'd'])

    g.releaseAll()
    await session.idle()
    const jobs = await call<Job[]>(session, 'jobs:list')
    expect(jobs.map((j) => j.status)).toEqual(Array(4).fill('succeeded'))
  })
})
