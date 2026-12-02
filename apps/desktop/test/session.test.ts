import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  Approval,
  AuditEntry,
  FeatureModule,
  Job,
  JobHandler,
  Settings,
} from '@libre/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { workerModules } from '../src/modules.worker'
import { createMigrationResolver } from '../src/worker/migrations'
import { createWorkerSession, type WorkerSessionDeps } from '../src/worker/session'

const packagesDir = fileURLToPath(new URL('../../../packages', import.meta.url))
const tmpDirs: string[] = []
const sessions: { close(): void }[] = []
afterEach(() => {
  for (const s of sessions.splice(0)) s.close()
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
    first.close()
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
    first.close()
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

  it('recovers jobs left running before the first tick', async () => {
    const dir = tmpDir()
    let release: () => void = () => {}
    let runs = 0
    const slow: JobHandler<unknown> = {
      type: 'slow',
      input: z.unknown(),
      run: async () => {
        runs++
        if (runs === 1) await new Promise<void>((r) => (release = r))
      },
    }
    const modules: FeatureModule[] = workerModules.map((m) =>
      m.id === 'ideas' ? { ...m, jobs: [...m.jobs, slow] } : m,
    )
    const first = setup({ modules }).session
    await call(first, 'project:create', { dir, ...details })
    await call(first, 'jobs:enqueue', { module: 'ideas', type: 'slow', input: {} })
    await vi.waitFor(() => expect(runs).toBe(1))
    first.close()

    const second = setup({ modules })
    await call(second.session, 'project:open', { dir })
    await second.session.idle()
    release()
    const jobs = await call<Job[]>(second.session, 'jobs:list')
    expect(jobs.map((j) => j.status)).toEqual(['succeeded'])
    expect(second.events[0]).toMatchObject({
      channel: 'jobs:updated',
      payload: { status: 'queued' },
    })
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
    session.close()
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
