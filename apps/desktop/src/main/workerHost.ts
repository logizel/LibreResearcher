import type {
  IpcEvents,
  Job,
  Project,
  ProjectCreateRequest,
  ProjectOpenRequest,
  Settings,
} from '@libre/contracts'
import type { MainToWorker, WorkerChannel, WorkerToMain } from '../shared/protocol'

/** One running worker process and its private port. */
export interface WorkerConnection {
  post(message: MainToWorker): void
  onMessage(cb: (message: WorkerToMain) => void): void
  onExit(cb: () => void): void
  kill(): void
}

export interface WorkerHostOptions {
  spawn(): WorkerConnection
  getSettings(): Settings
  /** `keyName`: see `getKey` in the protocol. */
  getKey(keyName: string): string | null
  onEvent<K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]): void
  /** Throws if the folder cannot work. Called before the open project is closed. */
  checkTarget(channel: 'project:open' | 'project:create', dir: string): void
  /** Something went wrong that no request can report. Shown to the researcher. */
  onError(message: string): void
  /** How long a worker may take to close before it is killed. */
  stopTimeoutMs?: number
}

export interface WorkerHost {
  open(req: ProjectOpenRequest): Promise<Project>
  create(req: ProjectCreateRequest): Promise<Project>
  current(): Project | null
  call(channel: WorkerChannel, arg: unknown): Promise<unknown>
  configChanged(): void
  /** Closes the project and ends the worker for good, because the app is closing. */
  stop(): Promise<void>
}

const CRASHED = 'The background worker stopped unexpectedly. Please try again.'
const CRASHED_TWICE =
  'The background worker stopped twice, so it was not restarted. Open the project again to continue.'
const NO_PROJECT = 'Open a project first.'
const CLOSING = 'The app is closing.'
const MAX_RESTARTS = 1

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Live {
  connection: WorkerConnection
  pending: Map<number, { resolve(value: unknown): void; reject(error: Error): void }>
  /** We asked it to stop, so its exit is not a crash. */
  stopping: boolean
  exited: Promise<void>
}

/**
 * Runs the worker: one process per open project. Opening another project ends the old process, so
 * nothing of the first project can keep running. After a crash the worker is restarted once and the
 * project reopened; a second crash is reported instead. Opening a project by hand starts over.
 */
export function createWorkerHost(opts: WorkerHostOptions): WorkerHost {
  const stopTimeoutMs = opts.stopTimeoutMs ?? 5000
  let live: Live | null = null
  let opened: { dir: string; project: Project } | null = null
  /** While true, a crash is reported by the open itself instead of causing a restart. */
  let switching = false
  let closing = false
  let restarts = 0
  /** Why calls cannot be served, if not simply because no project is open. */
  let failure: string | null = null
  /** Settles when a restart in progress is over. */
  let ready: Promise<void> = Promise.resolve()
  let queue: Promise<unknown> = Promise.resolve()
  let nextId = 1

  /** Also tells the window, so it never shows a project that is not open any more. */
  function setOpened(next: typeof opened, reason?: string): void {
    opened = next
    opts.onEvent('project:changed', {
      project: next?.project ?? null,
      ...(reason === undefined ? {} : { reason }),
    })
  }

  function start(): Live {
    if (closing) throw new Error(CLOSING)
    const connection = opts.spawn()
    let markExited = () => {}
    const started: Live = {
      connection,
      pending: new Map(),
      stopping: false,
      exited: new Promise((resolve) => {
        markExited = resolve
      }),
    }
    connection.onMessage((message) => onMessage(started, message))
    connection.onExit(() => {
      markExited()
      onExit(started)
    })
    connection.post({ kind: 'configure', settings: opts.getSettings() })
    live = started
    return started
  }

  function onMessage(from: Live, message: WorkerToMain): void {
    if (message.kind === 'response') {
      const call = from.pending.get(message.id)
      from.pending.delete(message.id)
      if (message.ok) call?.resolve(message.value)
      else call?.reject(new Error(message.error))
    } else if (message.kind === 'getKey') {
      from.connection.post(answerKey(message.id, message.keyName))
    } else if (!from.stopping) {
      opts.onEvent(message.channel, message.payload)
    }
  }

  function answerKey(id: number, keyName: string): MainToWorker {
    try {
      return { kind: 'key', id, key: opts.getKey(keyName) }
    } catch (e) {
      return { kind: 'key', id, key: null, error: messageOf(e) }
    }
  }

  function send(to: Live, channel: WorkerChannel, arg: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = nextId++
      to.pending.set(id, { resolve, reject })
      try {
        to.connection.post({ kind: 'request', id, channel, arg })
      } catch (e) {
        to.pending.delete(id)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
  }

  function rejectPending(of: Live, message: string): void {
    for (const call of of.pending.values()) call.reject(new Error(message))
    of.pending.clear()
  }

  function onExit(gone: Live): void {
    if (live === gone) live = null
    if (gone.stopping) return
    rejectPending(gone, CRASHED)
    if (switching) return
    if (!opened) return
    if (restarts >= MAX_RESTARTS) {
      failure = CRASHED_TWICE
      setOpened(null, CRASHED_TWICE)
      opts.onError(CRASHED_TWICE)
      return
    }
    restarts++
    ready = reopenAfterCrash(opened.dir)
  }

  async function reopenAfterCrash(dir: string): Promise<void> {
    let worker: Live | null = null
    try {
      worker = start()
      const project = (await send(worker, 'project:open', { dir })) as Project
      setOpened({ dir, project })
      const jobs = (await send(worker, 'jobs:list', undefined)) as Job[]
      for (const job of jobs) opts.onEvent('jobs:updated', job)
    } catch (e) {
      // Crashed again, or stopped on purpose: already dealt with there.
      if (live !== worker || worker?.stopping) return
      failure = `The background worker was restarted, but the project could not be reopened: ${messageOf(e)}`
      setOpened(null, failure)
      opts.onError(failure)
      await stopLive()
    }
  }

  async function stopLive(): Promise<void> {
    const worker = live
    if (!worker) return
    worker.stopping = true
    rejectPending(worker, 'The project was closed.')
    worker.connection.post({ kind: 'close' })
    let timer: NodeJS.Timeout | undefined
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), stopTimeoutMs)
    })
    if ((await Promise.race([worker.exited, timedOut])) === 'timeout') {
      worker.connection.kill()
      await worker.exited
    }
    clearTimeout(timer)
    if (live === worker) live = null
  }

  function inOrder<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn)
    queue = run.catch(() => {})
    return run
  }

  function switchTo(
    channel: 'project:open' | 'project:create',
    req: ProjectOpenRequest | ProjectCreateRequest,
  ): Promise<Project> {
    return inOrder(async () => {
      opts.checkTarget(channel, req.dir)
      const previous = opened
      switching = true
      try {
        opened = null
        await stopLive()
        restarts = 0
        failure = null
        try {
          const project = (await send(start(), channel, req)) as Project
          setOpened({ dir: req.dir, project })
          return project
        } catch (e) {
          await stopLive()
          if (previous) await goBackTo(previous.dir)
          throw e
        }
      } finally {
        switching = false
      }
    })
  }

  /** The new project would not open, so return to the one that was open before. */
  async function goBackTo(dir: string): Promise<void> {
    try {
      setOpened({ dir, project: (await send(start(), 'project:open', { dir })) as Project })
    } catch {
      // The caller already reports why the new project failed; no project is open now.
      await stopLive()
      setOpened(null)
    }
  }

  return {
    open: (req) => switchTo('project:open', req),
    create: (req) => switchTo('project:create', req),
    current: () => opened?.project ?? null,
    async call(channel, arg) {
      await ready
      if (!opened || !live) throw new Error(failure ?? NO_PROJECT)
      return send(live, channel, arg)
    },
    configChanged() {
      live?.connection.post({ kind: 'configure', settings: opts.getSettings() })
    },
    // Not queued behind an open: that open may be what is stuck.
    async stop() {
      closing = true
      opened = null
      await stopLive()
    },
  }
}
