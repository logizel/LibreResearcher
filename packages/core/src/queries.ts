import type {
  FeatureModule,
  ModelRegistry,
  ModuleId,
  Ports,
  QueryContext,
  QueryHandler,
} from '@libre/contracts'
import { writeAudit } from './audit'
import type { ProjectHandle } from './db/open'
import { readProjectFile } from './db/projectFiles'
import { type AppHost, createBaseContext } from './host'
import { MAX_TIMER_MS } from './timers'

export const DEFAULT_QUERY_MS = 30_000
const DEFAULT_STOP_WAIT_MS = 2000
const CLOSED = 'The project was closed.'

export type DataEvent = { type: 'data'; module: ModuleId; topic?: string }

export interface QueryRunnerOptions {
  project: ProjectHandle
  modules: FeatureModule[]
  ports: Ports
  models: ModelRegistry
  emit: (e: DataEvent) => void
  host?: AppHost
  /** Removes source keys from what a query saves in the audit log or announces. */
  scrub?: <T>(value: T) => T
  now?: () => number
  /** How long `stop()` waits for queries that ignore their signal. Defaults to 2 seconds. */
  stopWaitMs?: number
}

export interface QueryRunner {
  /** Checks the input and runs the query. Several run at once, also while a job runs. */
  call(module: ModuleId, name: string, input: unknown): Promise<unknown>
  /** Aborts and settles every call, and refuses new ones. */
  stop(): Promise<void>
}

/** Runs the queries that screens call through `feature:call`. */
export function createQueryRunner(opts: QueryRunnerOptions): QueryRunner {
  const { project } = opts
  const scrub = opts.scrub ?? (<T>(value: T) => value)
  const now = opts.now ?? Date.now
  const running = new Set<AbortController>()
  const liveHandlers = new Set<Promise<unknown>>()
  let stopped = false

  function find(module: ModuleId, name: string): QueryHandler<unknown> {
    const owner = opts.modules.find((m) => m.id === module)
    if (!owner) throw new Error(`Unknown module "${module}"`)
    const queries = owner.queries ?? {}
    if (!Object.hasOwn(queries, name)) throw new Error(`"${module}" has no query "${name}"`)
    return queries[name] as QueryHandler<unknown>
  }

  async function call(module: ModuleId, name: string, rawInput: unknown): Promise<unknown> {
    if (stopped) throw new Error(CLOSED)
    const handler = find(module, name)
    const parsed = handler.input.safeParse(rawInput)
    if (!parsed.success) {
      throw new Error(`Wrong input for "${module}" query "${name}": ${parsed.error.message}`)
    }

    const maxMs = handler.maxMs ?? DEFAULT_QUERY_MS
    const controller = new AbortController()
    const { signal } = controller
    let ended = false
    const assertOpen = () => {
      if (ended) throw new Error(`Query "${name}": context used after its call ended`)
    }
    // The shared part keeps `settings` as a getter, so it always shows the newest settings.
    const own: Omit<QueryContext, keyof ReturnType<typeof createBaseContext>> = {
      ports: opts.ports,
      signal,
      readFile: (file) => readProjectFile(project.dir, file, signal),
      dataChanged(topic) {
        assertOpen()
        try {
          opts.emit({
            type: 'data',
            module,
            ...(topic === undefined ? {} : { topic: scrub(topic) }),
          })
        } catch {
          // Events are notifications. A listener that throws must not break the query.
        }
      },
      audit(e) {
        assertOpen()
        const entry = { ...e, detail: scrub(e.detail) }
        writeAudit(project.db, {
          ...entry,
          id: crypto.randomUUID(),
          ts: now(),
          module,
          jobId: null,
        })
      },
    }
    const ctx: QueryContext = Object.assign(createBaseContext(opts), own)

    // A limit longer than a timer can wait means no limit, as for jobs.
    const timer =
      maxMs <= MAX_TIMER_MS
        ? setTimeout(
            () => controller.abort(new Error(`Query "${name}" took longer than ${maxMs} ms`)),
            maxMs,
          )
        : undefined
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    running.add(controller)
    const run = (async () => handler.run(ctx, parsed.data))()
    liveHandlers.add(run)
    const forget = () => void liveHandlers.delete(run)
    run.then(forget, forget)
    try {
      return await Promise.race([run, aborted])
    } finally {
      ended = true
      clearTimeout(timer)
      running.delete(controller)
    }
  }

  return {
    call,
    async stop() {
      stopped = true
      for (const controller of running) controller.abort(new Error(CLOSED))
      let timer: NodeJS.Timeout | undefined
      const waitedLongEnough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, opts.stopWaitMs ?? DEFAULT_STOP_WAIT_MS)
      })
      await Promise.race([Promise.allSettled(liveHandlers), waitedLongEnough])
      clearTimeout(timer)
    },
  }
}
