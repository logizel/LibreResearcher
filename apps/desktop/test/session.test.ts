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

const packagesDir = fileURLToPath(new URL('../../../packages', import.meta.url))
const tmpDirs: string[] = []
const servers: http.Server[] = []
const sessions: { close(): Promise<void> }[] = []
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close()
  for (const s of servers.splice(0)) s.close()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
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
    modules: workerModules,
    migrationsFor: createMigrationResolver({ packaged: false, resourcesPath: '', packagesDir }),
    fakePorts: true,
    fakeModels: true,
    requestKey: async () => null,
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
    await first.close()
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
    await first.close()
    await expect(
      call(setup().session, 'project:create', { dir, ...details, name: 'Other' }),
    ).rejects.toThrow(/already/i)
    expect(await call(setup().session, 'project:open', { dir })).toMatchObject({ name: 'P' })
  })

  it('names the module whose migration failed', async () => {
    const good = createMigrationResolver({ packaged: false, resourcesPath: '', packagesDir })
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
      module: 'literature',
      type: 'literature.demo',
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
      payload: { jobId: job.id, message: 'starting' },
    })
  })

  it('cancelling reports the closed approval as updated', async () => {
    const { session, events } = setup()
    await call(session, 'project:create', { dir: tmpDir(), ...details })
    const job = await call<Job>(session, 'jobs:enqueue', {
      module: 'ideas',
      type: 'ideas.demo',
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
    await first.close()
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
    await first.close()
    // A clean close re-queues the job; a crash would have left it running.
    const good = createMigrationResolver({ packaged: false, resourcesPath: '', packagesDir })
    const db = openProject(dir, [{ id: 'core', migrationsFolder: good('core') }])
    db.db.update(coreJobs).set({ status: 'running' }).run()
    db.close()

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
    await Promise.all([first, second])
    await expect(call(session, 'project:create', { dir: tmpDir(), ...details })).rejects.toThrow(
      /closing/i,
    )
  })
})

describe('creating a project', () => {
  const good = createMigrationResolver({ packaged: false, resourcesPath: '', packagesDir })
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
    handle.close()
    return dir
  }
  const marker = (dir: string) => {
    const handle = openProject(dir, [{ id: 'core', migrationsFolder: good('core') }])
    const rows = handle.sqlite.prepare('select a from marker').all()
    handle.close()
    return rows
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('completes a project whose creation was cut short', async () => {
    const dir = unfinished()
    const { session } = setup()
    expect(await call(session, 'project:create', { dir, ...details })).toMatchObject({ name: 'P' })
    await session.close()
    expect(await call(setup().session, 'project:open', { dir })).toMatchObject({ name: 'P' })
  })

  it('refuses a folder that has a project, and leaves it untouched', async () => {
    const dir = tmpDir()
    const first = setup().session
    await call(first, 'project:create', { dir, ...details })
    await first.close()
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
          other.close()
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
    await session.close()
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
        await session.close()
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
