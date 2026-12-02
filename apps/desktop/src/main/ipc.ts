import {
  type IpcInvoke,
  type IpcInvokeChannel,
  IpcRequestSchemas,
  type KeyTestResult,
  type Project,
  type ProjectCreateRequest,
  type ProjectOpenRequest,
  type ProviderConfig,
} from '@libre/contracts'
import type { KeyVault } from '@libre/core'
import type { IpcReply } from '../shared/api'
import { INVOKE_CHANNELS } from '../shared/channels'
import type { WorkerArg, WorkerChannel, WorkerResult } from '../shared/protocol'
import type { SettingsStore } from './settings'

export interface IpcRouterDeps {
  vault: KeyVault
  settings: SettingsStore
  worker: {
    open(req: ProjectOpenRequest): Promise<Project>
    create(req: ProjectCreateRequest): Promise<Project>
    current(): Project | null
    call(channel: WorkerChannel, arg: unknown): Promise<unknown>
    /** Settings or stored keys changed. */
    configChanged(): void
  }
  pickDir(): Promise<string | null>
  testKey(provider: ProviderConfig, key: string, modelId: string): Promise<KeyTestResult>
}

export interface IpcRouter {
  handle(channel: string, arg: unknown): Promise<unknown>
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Where a provider's key gets sent. If this changes, the stored key must not follow. */
const destination = (p: ProviderConfig) => `${p.kind} ${p.baseURL ?? ''}`

/** Validates every request and answers it. No reply ever contains a key. */
export function createIpcRouter(deps: IpcRouterDeps): IpcRouter {
  const { vault, settings, worker } = deps
  const provider = (id: string) => settings.get().providers.find((p) => p.id === id)
  const forward =
    <K extends WorkerChannel>(channel: K) =>
    (arg?: WorkerArg<K>) =>
      worker.call(channel, arg) as Promise<WorkerResult<K>>

  const handlers: IpcInvoke = {
    'project:create': async (req) => {
      const project = await worker.create(req)
      settings.addRecent({ dir: req.dir, name: project.name })
      return project
    },
    'project:open': async (req) => {
      const project = await worker.open(req)
      settings.addRecent({ dir: req.dir, name: project.name })
      return project
    },
    'project:pickDir': () => deps.pickDir(),
    'project:recent': async () => settings.recent(),
    'project:current': async () => worker.current(),
    'jobs:enqueue': forward('jobs:enqueue'),
    'jobs:list': forward('jobs:list'),
    'jobs:cancel': forward('jobs:cancel'),
    'approvals:list': forward('approvals:list'),
    'approvals:respond': forward('approvals:respond'),
    'audit:list': forward('audit:list'),
    'keys:set': async ({ providerId, key, allowWeak }) => {
      if (!provider(providerId)) {
        throw new Error(`Provider "${providerId}" is not in settings. Save the provider first.`)
      }
      const result = vault.set(providerId, key, { allowWeak })
      if (result.stored) worker.configChanged()
      return result
    },
    'keys:test': async ({ providerId, modelId }) => {
      const cfg = provider(providerId)
      if (!cfg) return { ok: false, error: `Provider "${providerId}" is not in settings.` }
      const key = vault.get(providerId)
      if (key === null) return { ok: false, error: 'No key is stored for this provider.' }
      return deps.testKey(cfg, key, modelId)
    },
    'keys:status': async () => {
      const stored = new Set(vault.status().map((k) => k.providerId))
      return {
        keys: settings
          .get()
          .providers.map(({ id }) => ({ providerId: id, stored: stored.has(id) })),
        backend: vault.backend(),
      }
    },
    'settings:get': async () => settings.get(),
    'settings:set': async (next) => {
      const before = settings.get().providers
      settings.set(next)
      // A key belongs to the server it was entered for.
      for (const old of before) {
        const now = next.providers.find((p) => p.id === old.id)
        if (!now || destination(now) !== destination(old)) vault.delete(old.id)
      }
      worker.configChanged()
    },
  }

  return {
    async handle(channel, arg) {
      if (!Object.hasOwn(handlers, channel)) throw new Error(`Unknown channel "${channel}"`)
      const known = channel as IpcInvokeChannel
      const parsed = IpcRequestSchemas[known].safeParse(arg)
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => [...i.path, i.message].join(': '))
        throw new Error(`Invalid request for ${channel}: ${issues.join('; ')}`)
      }
      return (handlers[known] as (a: unknown) => Promise<unknown>)(parsed.data)
    },
  }
}

/** Connects the router to Electron. Only whitelisted channels, only from our own window. */
export function registerIpc<E>(
  ipcMain: { handle(channel: string, fn: (event: E, arg: unknown) => Promise<IpcReply>): void },
  router: IpcRouter,
  isTrustedSender: (event: E) => boolean,
): void {
  for (const channel of INVOKE_CHANNELS) {
    ipcMain.handle(channel, async (event, arg) => {
      if (!isTrustedSender(event)) return { ok: false, error: 'Not allowed' }
      try {
        return { ok: true, value: await router.handle(channel, arg) }
      } catch (e) {
        return { ok: false, error: messageOf(e) }
      }
    })
  }
}
