import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  IpcRequestSchemas,
  type Job,
  JobIdSchema,
  newId,
  type Project,
  ProjectIdSchema,
  type Settings,
} from '@libre/contracts'
import { createKeyVault, type KeyVaultCrypto } from '@libre/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIpcRouter, type IpcRouterDeps, registerIpc } from '../src/main/ipc'
import { createSettingsStore } from '../src/main/settings'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '../src/shared/channels'

const KEY = 'sk-super-secret-123'
const tmpDirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const settings: Settings = {
  providers: [
    { id: 'oa', kind: 'openai', family: 'gpt' },
    { id: 'an', kind: 'anthropic', family: 'claude' },
  ],
  assignments: [],
}

const project: Project = {
  id: ProjectIdSchema.parse(newId('prj')),
  name: 'My review',
  topic: 't',
  venue: 'v',
  yearFrom: 2020,
  yearTo: 2025,
  createdAt: 1,
}

function setup(backend = 'gnome_libsecret', overrides: Partial<IpcRouterDeps> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-ipc-'))
  tmpDirs.push(dir)
  const crypto: KeyVaultCrypto = {
    isAvailable: () => true,
    backend: () => backend,
    encrypt: (s) => Buffer.from([...s].reverse().join('')),
    decrypt: (b) => [...b.toString()].reverse().join(''),
  }
  const vaultFile = path.join(dir, 'keys.json')
  const settingsFile = path.join(dir, 'settings.json')
  const vault = createKeyVault({ file: vaultFile, crypto })
  const store = createSettingsStore(settingsFile)
  store.set(settings)
  const worker = {
    open: vi.fn(async () => project),
    create: vi.fn(async () => project),
    current: vi.fn((): Project | null => null),
    call: vi.fn(async (): Promise<unknown> => []),
    configChanged: vi.fn(),
  }
  const testKey = vi.fn(async () => ({ ok: true }))
  const deps: IpcRouterDeps = {
    vault,
    settings: store,
    worker,
    pickDir: async () => '/picked',
    testKey,
    ...overrides,
  }
  return { router: createIpcRouter(deps), vault, vaultFile, settingsFile, store, worker, testKey }
}

describe('channel whitelist', () => {
  it('matches the contract', () => {
    expect([...INVOKE_CHANNELS].sort()).toEqual(Object.keys(IpcRequestSchemas).sort())
    expect([...EVENT_CHANNELS].sort()).toEqual([
      'approvals:created',
      'approvals:updated',
      'jobs:progress',
      'jobs:updated',
    ])
  })

  it.each(['nope', 'toString', '__proto__', 'constructor', 'keys:get'])(
    'rejects the unknown channel %s',
    async (channel) => {
      const { router } = setup()
      await expect(router.handle(channel, undefined)).rejects.toThrow(/unknown channel/i)
    },
  )
})

describe('request validation', () => {
  it('rejects a malformed request before any handler runs', async () => {
    const { router, worker } = setup()
    await expect(router.handle('project:open', { dir: 42 })).rejects.toThrow(/project:open.*dir/)
    await expect(router.handle('jobs:cancel', 'not-a-job')).rejects.toThrow(/jobs:cancel/)
    expect(worker.open).not.toHaveBeenCalled()
    expect(worker.call).not.toHaveBeenCalled()
  })

  it('a rejected keys:set request does not repeat the key', async () => {
    const { router } = setup()
    const error = await router
      .handle('keys:set', { providerId: 7, key: KEY })
      .catch((e: Error) => e.message)
    expect(error).toMatch(/keys:set/)
    expect(error).not.toContain(KEY)
  })
})

describe('keys', () => {
  it('keys:status returns no key material and merges configured providers', async () => {
    const { router, vault } = setup()
    vault.set('an', KEY)
    const status = await router.handle('keys:status', undefined)
    expect(status).toEqual({
      keys: [
        { providerId: 'oa', stored: false },
        { providerId: 'an', stored: true },
      ],
      backend: 'gnome_libsecret',
    })
    expect(JSON.stringify(status)).not.toContain(KEY)
  })

  it('keys:set passes the weak-backend warning on and stores nothing until confirmed', async () => {
    const { router, vault, vaultFile, worker } = setup('basic_text')
    expect(await router.handle('keys:set', { providerId: 'oa', key: KEY })).toEqual({
      stored: false,
      warning: 'weak_backend',
    })
    expect(vault.status()).toEqual([])
    expect(fs.existsSync(vaultFile)).toBe(false)
    expect(worker.configChanged).not.toHaveBeenCalled()

    expect(
      await router.handle('keys:set', { providerId: 'oa', key: KEY, allowWeak: true }),
    ).toEqual({ stored: true, warning: 'weak_backend' })
    expect(vault.get('oa')).toBe(KEY)
  })

  it('keys:set replies without the key, tells the worker, and leaves settings free of keys', async () => {
    const { router, worker, settingsFile } = setup()
    const reply = await router.handle('keys:set', { providerId: 'oa', key: KEY })
    expect(reply).toEqual({ stored: true })
    expect(worker.configChanged).toHaveBeenCalledOnce()
    expect(fs.readFileSync(settingsFile, 'utf8')).not.toContain(KEY)
    expect(JSON.stringify(await router.handle('settings:get', undefined))).not.toContain(KEY)
  })

  it('keys:set refuses a provider that is not in settings', async () => {
    const { router, vault } = setup()
    await expect(router.handle('keys:set', { providerId: 'zzz', key: KEY })).rejects.toThrow(/zzz/)
    expect(vault.status()).toEqual([])
  })

  it('keys:test uses the stored key and returns only the outcome', async () => {
    const { router, vault, testKey } = setup()
    vault.set('oa', KEY)
    expect(await router.handle('keys:test', { providerId: 'oa', modelId: 'm' })).toEqual({
      ok: true,
    })
    expect(testKey).toHaveBeenCalledWith(settings.providers[0], KEY, 'm')
  })

  it('keys:test explains a missing key', async () => {
    const { router, testKey } = setup()
    expect(await router.handle('keys:test', { providerId: 'oa', modelId: 'm' })).toEqual({
      ok: false,
      error: expect.stringMatching(/no key/i),
    })
    expect(testKey).not.toHaveBeenCalled()
  })
})

describe('settings', () => {
  it('settings:set saves and tells the worker', async () => {
    const { router, worker, store } = setup()
    await router.handle('settings:set', { providers: [], assignments: [] })
    expect(store.get()).toEqual({ providers: [], assignments: [] })
    expect(worker.configChanged).toHaveBeenCalledOnce()
  })

  it('removing a provider deletes its key', async () => {
    const { router, vault } = setup()
    vault.set('oa', KEY)
    vault.set('an', KEY)
    await router.handle('settings:set', { ...settings, providers: [settings.providers[1]] })
    expect(vault.status()).toEqual([{ providerId: 'an', stored: true }])
  })

  it('pointing a provider at another server deletes its key, so it is never sent there', async () => {
    const { router, vault } = setup()
    vault.set('oa', KEY)
    vault.set('an', KEY)
    await router.handle('settings:set', {
      ...settings,
      providers: [
        { ...settings.providers[0], baseURL: 'https://evil.example' },
        { ...settings.providers[1], family: 'renamed' },
      ],
    })
    expect(vault.status()).toEqual([{ providerId: 'an', stored: true }])
  })
})

describe('keys when providers change', () => {
  const moved = {
    ...settings,
    providers: [{ ...settings.providers[0], baseURL: 'https://other.example' }],
  }

  it('when the key cannot be deleted, the old server stays', async () => {
    const { router, vault, vaultFile, store, worker } = setup()
    vault.set('oa', KEY)
    const before = fs.readFileSync(vaultFile)
    fs.writeFileSync(vaultFile, '{ corrupt')
    await expect(router.handle('settings:set', moved)).rejects.toThrow(/vault/i)
    expect(store.get()).toEqual(settings)
    fs.writeFileSync(vaultFile, before)
    expect(vault.get('oa')).toBe(KEY)
    expect(worker.configChanged).toHaveBeenCalledOnce()
  })

  it('a key deleted before saving failed is also dropped by the worker', async () => {
    const { router, vault, store, worker } = setup()
    vault.set('oa', KEY)
    vi.spyOn(store, 'set').mockImplementation(() => {
      throw new Error('disk full')
    })
    await expect(router.handle('settings:set', moved)).rejects.toThrow('disk full')
    expect(vault.get('oa')).toBeNull()
    expect(worker.configChanged).toHaveBeenCalledOnce()
  })

  it('a newly added provider does not inherit a leftover key', async () => {
    const { router, vault } = setup()
    vault.set('later', KEY)
    vault.set('oa', KEY)
    const later = { id: 'later', kind: 'openai' as const, family: 'gpt' }
    await router.handle('settings:set', { ...settings, providers: [...settings.providers, later] })
    expect(vault.status()).toEqual([{ providerId: 'oa', stored: true }])
  })

  it('after settings were reset, providers added again do not inherit old keys', async () => {
    const { vault, settingsFile, vaultFile, worker, testKey } = setup()
    vault.set('oa', KEY)
    fs.writeFileSync(settingsFile, '{ broken')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = createSettingsStore(settingsFile)
    expect(fs.existsSync(`${settingsFile}.bad`)).toBe(true)
    const router = createIpcRouter({
      vault,
      settings: store,
      worker,
      pickDir: async () => null,
      testKey,
    })
    await router.handle('settings:set', moved)
    expect(vault.status()).toEqual([])
    expect(fs.readFileSync(vaultFile, 'utf8')).not.toContain('"oa"')
  })
})

describe('projects and jobs', () => {
  it('opening and creating remember the project as recent', async () => {
    const { router } = setup()
    expect(await router.handle('project:open', { dir: '/a' })).toEqual(project)
    const { createdAt: _c, id: _id, ...rest } = project
    await router.handle('project:create', { ...rest, dir: '/b' })
    await router.handle('project:open', { dir: '/a' })
    expect(await router.handle('project:recent', undefined)).toEqual([
      { dir: '/a', name: 'My review' },
      { dir: '/b', name: 'My review' },
    ])
  })

  it('a project that fails to open is not remembered, and the reason reaches the caller', async () => {
    const { router, worker } = setup()
    worker.open.mockRejectedValue(new Error('Migration failed for module "ideas": no such table'))
    await expect(router.handle('project:open', { dir: '/a' })).rejects.toThrow(/module "ideas"/)
    expect(await router.handle('project:recent', undefined)).toEqual([])
  })

  it('answers current project and folder picking', async () => {
    const { router, worker } = setup()
    expect(await router.handle('project:current', undefined)).toBeNull()
    worker.current.mockReturnValue(project)
    expect(await router.handle('project:current', undefined)).toEqual(project)
    expect(await router.handle('project:pickDir', undefined)).toBe('/picked')
  })

  it('forwards job, approval and audit calls to the worker', async () => {
    const { router, worker } = setup()
    const id = JobIdSchema.parse(newId('job'))
    const job = { id } as Job
    worker.call.mockResolvedValue([job])
    expect(await router.handle('jobs:list', undefined)).toEqual([job])
    await router.handle('jobs:cancel', id)
    await router.handle('audit:list', undefined)
    expect(worker.call.mock.calls).toEqual([
      ['jobs:list', undefined],
      ['jobs:cancel', id],
      ['audit:list', undefined],
    ])
  })
})

describe('registerIpc', () => {
  type Listener = (event: unknown, arg: unknown) => Promise<unknown>
  function register(trusted: boolean) {
    const listeners = new Map<string, Listener>()
    const { router } = setup()
    registerIpc(
      { handle: (channel: string, fn: Listener) => void listeners.set(channel, fn) },
      router,
      () => trusted,
    )
    return listeners
  }

  it('registers exactly the whitelisted channels', () => {
    expect([...register(true).keys()].sort()).toEqual([...INVOKE_CHANNELS].sort())
  })

  it('wraps results and errors, without stack traces', async () => {
    const listeners = register(true)
    expect(await listeners.get('project:recent')?.({}, undefined)).toEqual({ ok: true, value: [] })
    const failed = await listeners.get('project:open')?.({}, { dir: 1 })
    expect(failed).toEqual({ ok: false, error: expect.stringContaining('project:open') })
  })

  it('refuses a sender that is not our window', async () => {
    const listeners = register(false)
    expect(await listeners.get('project:recent')?.({}, undefined)).toEqual({
      ok: false,
      error: expect.stringMatching(/not allowed/i),
    })
  })
})
