import type { IpcEvents, IpcInvoke, Settings } from '@libre/contracts'

// Messages between main and the worker, over a private port the renderer cannot reach.

/** The channels main forwards to the worker. */
export type WorkerChannel =
  | 'project:create'
  | 'project:open'
  | 'jobs:enqueue'
  | 'jobs:list'
  | 'jobs:cancel'
  | 'approvals:list'
  | 'approvals:respond'
  | 'audit:list'
  | 'feature:call'

export type WorkerArg<K extends WorkerChannel> = Parameters<IpcInvoke[K]>[0]
export type WorkerResult<K extends WorkerChannel> = Awaited<ReturnType<IpcInvoke[K]>>

/** Sent once, with the port, as soon as the worker says it is ready. */
export interface WorkerInit {
  packaged: boolean
  resourcesPath: string
  /** The repo's `packages` folder. Only used when not packaged. */
  packagesDir: string
  fakePorts: boolean
  fakeModels: boolean
  /** The app's own folder, for downloaded models and tools. */
  dataDir: string
  /** The built test module, for tests only. Null in a packaged app. */
  testModule: { file: string; migrations: string } | null
}

export type MainToWorker =
  | { kind: 'request'; id: number; channel: WorkerChannel; arg: unknown }
  /** Sent at the start, and again when settings or stored keys change. */
  | { kind: 'configure'; settings: Settings }
  | { kind: 'key'; id: number; key: string | null; error?: string }
  | { kind: 'close' }

export type WorkerEvent = {
  [K in keyof IpcEvents]: { kind: 'event'; channel: K; payload: IpcEvents[K] }
}[keyof IpcEvents]

export type WorkerToMain =
  | { kind: 'response'; id: number; ok: true; value: unknown }
  | { kind: 'response'; id: number; ok: false; error: string }
  /** `keyName` is a provider's name, or a source key's id after `SECRET_VAULT_PREFIX`. */
  | { kind: 'getKey'; id: number; keyName: string }
  | WorkerEvent
