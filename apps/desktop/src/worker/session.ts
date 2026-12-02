import fs from 'node:fs'
import path from 'node:path'
import {
  type FeatureModule,
  type IpcEvents,
  type ModelRegistry,
  newId,
  type Project,
  type ProjectCreateRequest,
  ProjectIdSchema,
  type Settings,
} from '@libre/contracts'
import {
  coreProject,
  createJobRunner,
  createModelRegistry,
  type JobRunner,
  listAudit,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
  wirePorts,
} from '@libre/core'
import type { WorkerArg, WorkerChannel, WorkerResult } from '../shared/protocol'
import { createKeyCache } from './keyCache'
import type { MigrationResolver } from './migrations'
import { createTickPump, type TickPump } from './pump'

export interface WorkerSessionDeps {
  modules: FeatureModule[]
  migrationsFor: MigrationResolver
  fakePorts: boolean
  fakeModels: boolean
  /** Asks main for one key. */
  requestKey(providerId: string): Promise<string | null>
  emit<K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]): void
  log(message: string): void
}

export interface WorkerSession {
  handle<K extends WorkerChannel>(channel: K, arg: WorkerArg<K>): Promise<WorkerResult<K>>
  /** Settings or stored keys changed: fetch the keys that are needed now. */
  configure(settings: Settings): Promise<void>
  /** Resolves when no job is running or queued to run. */
  idle(): Promise<void>
  close(): void
}

type Handlers = {
  [K in WorkerChannel]: (arg: WorkerArg<K>) => WorkerResult<K> | Promise<WorkerResult<K>>
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Everything the worker does for one project. Opens at most one. */
export function createWorkerSession(deps: WorkerSessionDeps): WorkerSession {
  let settings: Settings = { providers: [], assignments: [] }
  let project: ProjectHandle | null = null
  let runner: JobRunner | null = null
  let pump: TickPump | null = null
  /** Settles when the keys for the current settings have arrived. */
  let keysReady: Promise<void> = Promise.resolve()

  const keys = createKeyCache({ request: deps.requestKey, warn: deps.log })

  /** Reads settings and keys at call time, so changes apply to the next model request. */
  const models: ModelRegistry = {
    forAgent: (agentId) =>
      createModelRegistry({ settings, getKey: keys.get, fake: deps.fakeModels }).forAgent(agentId),
  }

  function emit(e: RunnerEvent): void {
    if (e.type === 'job') deps.emit('jobs:updated', e.job)
    else if (e.type === 'progress') {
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

  /** Opens the database, gets the project row from `identify`, then starts the job runner. */
  function start(dir: string, identify: (handle: ProjectHandle) => Project): Project {
    if (project) throw new Error('This worker already has a project open.')
    const handle = openDatabase(dir)
    try {
      const identity = identify(handle)
      const jobs = createJobRunner({
        project: handle,
        modules: deps.modules,
        ports: wirePorts(
          deps.modules.map((m) => m.providePorts?.(handle.db) ?? {}),
          { fakes: deps.fakePorts },
        ),
        models,
        emit,
      })
      jobs.recover()
      project = handle
      runner = jobs
      pump = createTickPump({
        before: () => keysReady,
        tick: () => jobs.tick(),
        onError: (e) => deps.log(`Running jobs failed: ${messageOf(e)}`),
      })
      pump.wake()
      return identity
    } catch (e) {
      handle.close()
      throw e
    }
  }

  const databaseFile = (dir: string) => path.join(dir, 'project.sqlite')

  function create(req: ProjectCreateRequest): Project {
    if (!path.isAbsolute(req.dir)) throw new Error('The project folder must be a full path.')
    const { dir, ...details } = req
    return start(dir, (handle) => {
      if (readProject(handle)) throw new Error(`There is already a project in ${dir}. Open it.`)
      const row = { ...details, id: ProjectIdSchema.parse(newId('prj')), createdAt: Date.now() }
      handle.db.insert(coreProject).values(row).run()
      return row
    })
  }

  function open(dir: string): Project {
    // Checked first, because opening the database would create it.
    if (!fs.existsSync(databaseFile(dir))) throw new Error(`There is no project in ${dir}.`)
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
  }

  return {
    async handle<K extends WorkerChannel>(channel: K, arg: WorkerArg<K>) {
      const result = await handlers[channel](arg)
      return result as WorkerResult<K>
    },
    configure(next) {
      settings = next
      if (!deps.fakeModels) {
        const assigned = next.assignments.flatMap((a) => a.models.map((m) => m.providerId))
        keysReady = keys.refresh(assigned)
      }
      return keysReady
    },
    async idle() {
      await pump?.idle()
    },
    close() {
      pump?.stop()
      project?.close()
      project = null
      runner = null
      pump = null
    },
  }
}
