import fs from 'node:fs'
import path from 'node:path'
import {
  type AppSettings,
  DEFAULT_JOB_CONCURRENCY,
  type FeatureModule,
  type IpcEvents,
  type ModelRegistry,
  newId,
  type Project,
  type ProjectCreateRequest,
  ProjectIdSchema,
  type SecretId,
  SecretIdSchema,
  type Settings,
} from '@libre/contracts'
import {
  type AppHost,
  coreProject,
  createBaseContext,
  createJobRunner,
  createKeyRedactor,
  createModelRegistry,
  createQueryRunner,
  hasProject,
  type JobRunner,
  listAudit,
  openProject,
  type ProjectHandle,
  type QueryRunner,
  type RunnerEvent,
  redactModel,
  wirePorts,
} from '@libre/core'
import { checkProjectFolder } from '../shared/projectFolder'
import type { WorkerArg, WorkerChannel, WorkerResult } from '../shared/protocol'
import { fetchKeys } from './keys'
import type { MigrationResolver } from './migrations'
import { createTickPump, type TickPump } from './pump'
import { exactBytes } from './reply'

export interface WorkerSessionDeps {
  modules: FeatureModule[]
  migrationsFor: MigrationResolver
  fakePorts: boolean
  fakeModels: boolean
  /** The app's own folder, for downloaded models and tools. Created when needed. */
  dataDir: string
  /** Asks main for one key. */
  requestKey(providerId: string): Promise<string | null>
  /** Asks main for one source key. */
  requestSecret(id: SecretId): Promise<string | null>
  emit<K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]): void
  log(message: string): void
}

export interface WorkerSession {
  handle<K extends WorkerChannel>(channel: K, arg: WorkerArg<K>): Promise<WorkerResult<K>>
  /** Settings or stored keys changed: fetch the keys that are needed now. */
  configure(settings: Settings): Promise<void>
  /** Resolves when no job is running or queued to run. */
  idle(): Promise<void>
  /** Stops the running job without using an attempt, then closes the database. */
  close(): Promise<void>
}

type Handlers = {
  [K in WorkerChannel]: (arg: WorkerArg<K>) => WorkerResult<K> | Promise<WorkerResult<K>>
}

/** A shorter source key could be a plain word, so it is only removed from errors. */
const LONG_SECRET = 8

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Everything the worker does for one project. Opens at most one. */
export function createWorkerSession(deps: WorkerSessionDeps): WorkerSession {
  /** Settings and their keys change together, so a key is never used with another server. */
  let active: {
    settings: Settings
    keys: ReadonlyMap<string, string>
    secrets: ReadonlyMap<SecretId, string>
  } = { settings: { providers: [], assignments: [] }, keys: new Map(), secrets: new Map() }
  /** The newest `configure` call. */
  let latest = 0
  /** Settles when the newest settings and their keys are in use. */
  let configured: Promise<void> = Promise.resolve()
  let project: ProjectHandle | null = null
  let runner: JobRunner | null = null
  let pump: TickPump | null = null
  let queries: QueryRunner | null = null
  let closing: Promise<void> | null = null
  let announceClose = () => {}
  const closeRequested = new Promise<void>((resolve) => {
    announceClose = resolve
  })

  /** Knows every key this worker ever received. */
  const redactor = createKeyRedactor()
  /** Knows source keys only. Worker code gets those, so what it saves or shows is cleaned of them. */
  const secretRedactor = createKeyRedactor()
  const scrub = <T>(value: T): T => secretRedactor.redactValue(value) as T
  const log = (message: string) => deps.log(redactor.redact(message))

  const models: ModelRegistry = {
    forAgent(agentId) {
      const { settings, keys } = active
      const registry = createModelRegistry({
        settings,
        getKey: (id) => keys.get(id) ?? null,
        fake: deps.fakeModels,
      })
      return registry
        .forAgent(agentId)
        .map(({ ref, model }) => ({ ref, model: redactModel(model, redactor) }))
    },
  }

  async function configure(settings: Settings): Promise<void> {
    const mine = ++latest
    const assigned = settings.assignments.flatMap((a) => a.models.map((m) => m.providerId))
    const [keys, secrets] = await Promise.all([
      fetchKeys(deps.fakeModels ? [] : assigned, {
        warn: log,
        async request(providerId) {
          const key = await deps.requestKey(providerId)
          if (key !== null) redactor.add(key)
          return key
        },
      }),
      fetchKeys(SecretIdSchema.options, {
        warn: log,
        async request(id) {
          const key = await deps.requestSecret(id)
          if (key !== null) redactor.add(key)
          if (key !== null && key.length >= LONG_SECRET) secretRedactor.add(key)
          return key
        },
      }),
    ])
    // Newer settings arrived meanwhile; theirs are the right keys.
    if (mine !== latest) return
    active = { settings, keys, secrets }
    // A higher job limit lets waiting jobs start now.
    pump?.wake()
  }

  function emit(e: RunnerEvent): void {
    if (e.type === 'job') deps.emit('jobs:updated', e.job)
    else if (e.type === 'data') {
      const { type: _type, ...change } = e
      deps.emit('data:changed', change)
    } else if (e.type === 'progress') {
      const { type: _type, ...progress } = e
      deps.emit('jobs:progress', progress)
    } else {
      const pending = e.approval.status === 'pending'
      deps.emit(pending ? 'approvals:created' : 'approvals:updated', e.approval)
    }
  }

  function openDatabase(dir: string): ProjectHandle {
    return openProject(
      dir,
      (['core', ...deps.modules.map((m) => m.id)] as const).map((id) => ({
        id,
        migrationsFolder: deps.migrationsFor(id),
      })),
    )
  }

  function readProject(handle: ProjectHandle): Project | null {
    const row = handle.db.select().from(coreProject).get()
    return row ? { ...row, id: ProjectIdSchema.parse(row.id) } : null
  }

  /**
   * Opens the database and starts the job runner. `identify` gets the project row. It comes last, so
   * a new project only gets its row once everything else worked.
   */
  function start(dir: string, identify: (handle: ProjectHandle) => Project): Project {
    if (closing) throw new Error('This worker is closing.')
    if (project) throw new Error('This worker already has a project open.')
    const handle = openDatabase(dir)
    try {
      fs.mkdirSync(deps.dataDir, { recursive: true })
      const host: AppHost = {
        dataDir: deps.dataDir,
        settings: (): AppSettings => active.settings.app ?? {},
        secret: (id) => active.secrets.get(id) ?? null,
      }
      const context = createBaseContext({ project: handle, models, host })
      // With fake ports, nobody's own ports are even built.
      const provided = deps.fakePorts
        ? []
        : deps.modules.map((m) => m.providePorts?.(context) ?? {})
      const ports = wirePorts(provided, { fakes: deps.fakePorts })
      const shared = { project: handle, modules: deps.modules, ports, models, emit, host, scrub }
      const jobs = createJobRunner({
        ...shared,
        redact: redactor.redact,
        concurrency: () => active.settings.jobConcurrency ?? DEFAULT_JOB_CONCURRENCY,
      })
      jobs.recover()
      const identity = identify(handle)
      project = handle
      runner = jobs
      queries = createQueryRunner(shared)
      pump = createTickPump({
        ready: () => configured,
        tick: () => jobs.tick(),
        onError: (e) => log(`Running jobs failed: ${messageOf(e)}`),
      })
      pump.wake()
      return identity
    } catch (e) {
      try {
        handle.close()
      } catch (closeError) {
        log(`Closing the database failed: ${messageOf(closeError)}`)
      }
      throw e
    }
  }

  const databaseFiles = (dir: string) =>
    ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm'].map((f) => path.join(dir, f))

  /** After a failed creation: removes the database, but only if it is this attempt's own leftover. */
  function removeLeftovers(dir: string, alreadyThere: Set<string>): void {
    const files = databaseFiles(dir)
    // With an older database, its -wal file can hold its data too, so nothing may go.
    if (files.some((f) => alreadyThere.has(f))) return
    try {
      if (hasProject(dir)) return
      for (const file of files) fs.rmSync(file, { force: true })
    } catch (e) {
      // The caller reports why creating failed; this is only a note.
      log(`Removing the unfinished project in ${dir} failed: ${messageOf(e)}`)
    }
  }

  function create(req: ProjectCreateRequest): Project {
    const { dir, ...details } = req
    checkProjectFolder('project:create', dir)
    const alreadyThere = new Set(databaseFiles(dir).filter((f) => fs.existsSync(f)))
    try {
      return start(dir, (handle) => {
        if (readProject(handle)) {
          throw new Error(`There is already a project in ${dir}. Open it instead.`)
        }
        const row = { ...details, id: ProjectIdSchema.parse(newId('prj')), createdAt: Date.now() }
        handle.db.insert(coreProject).values(row).run()
        return row
      })
    } catch (e) {
      removeLeftovers(dir, alreadyThere)
      throw e
    }
  }

  function open(dir: string): Project {
    // Checked first, because opening the database would create it.
    checkProjectFolder('project:open', dir)
    return start(dir, (handle) => {
      const existing = readProject(handle)
      if (!existing) throw new Error(`There is no project in ${dir}.`)
      return existing
    })
  }

  function need(): { project: ProjectHandle; runner: JobRunner; pump: TickPump } {
    if (!project || !runner || !pump) throw new Error('Open a project first.')
    return { project, runner, pump }
  }

  const handlers: Handlers = {
    'project:create': create,
    'project:open': ({ dir }) => open(dir),
    'jobs:enqueue': ({ module, type, input }) => {
      const { runner, pump } = need()
      const id = runner.enqueue(module, type, input)
      const job = runner.list().find((j) => j.id === id)
      if (!job) throw new Error(`Job ${id} was not stored.`)
      pump.wake()
      return job
    },
    'jobs:list': () => need().runner.list(),
    'jobs:cancel': (id) => need().runner.cancel(id),
    'approvals:list': () => need().runner.listApprovals(),
    'approvals:respond': ({ id, ...answer }) => {
      const { runner, pump } = need()
      runner.respond(id, answer)
      pump.wake()
    },
    'audit:list': () => listAudit(need().project.db),
    'feature:call': async ({ module, name, input }) => {
      // Like jobs, queries wait until settings and source keys have arrived.
      await Promise.race([configured, closeRequested])
      if (closing) throw new Error('The project was closed.')
      if (!queries) throw new Error('Open a project first.')
      return scrub(exactBytes(await queries.call(module, name, input)))
    },
  }

  async function shutDown(): Promise<void> {
    const open = { project, runner, queries }
    announceClose()
    pump?.stop()
    queries = null
    project = null
    runner = null
    pump = null
    try {
      await Promise.all([open.queries?.stop(), open.runner?.stop()])
    } finally {
      open.project?.close()
    }
  }

  return {
    async handle<K extends WorkerChannel>(channel: K, arg: WorkerArg<K>) {
      try {
        const result = await handlers[channel](arg)
        return result as WorkerResult<K>
      } catch (e) {
        throw new Error(redactor.redact(messageOf(e)))
      }
    },
    configure(settings) {
      configured = configure(settings)
      return configured
    },
    async idle() {
      await pump?.idle()
    },
    close() {
      closing ??= shutDown()
      return closing
    },
  }
}
