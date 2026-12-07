import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  INVOKE_CHANNELS,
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
import { z } from 'zod'
import { createIpcRouter, type IpcRouterDeps, registerIpc } from '../src/main/ipc'
import { createSettingsStore } from '../src/main/settings'

const KEY = 'sk-super-secret-123'
const tmpDirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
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

const settings: Settings = {
  providers: [
    { id: 'oa', kind: 'openai', family: 'gpt' },
    { id: 'an', kind: 'anthropic', family: 'claude' },
  ],
  assignments: [],
}

/** A new channel does not belong here until main handles it. */
const BUILT = [
  'project:create',
  'project:open',
  'project:pickDir',
  'project:recent',
  'project:current',
  'jobs:enqueue',
  'jobs:list',
  'jobs:cancel',
  'approvals:list',
  'approvals:respond',
  'audit:list',
  'feature:call',
  'keys:set',
  'keys:test',
  'keys:status',
  'secrets:set',
  'secrets:delete',
  'secrets:status',
  'settings:get',
  'settings:set',
]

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
  const listModels = vi.fn(async () => ({ ok: true as const, models: ['m1', 'm2'] }))
  const deps: IpcRouterDeps = {
    vault,
    settings: store,
    worker,
    pickDir: async () => '/picked',
    testKey,
    listModels,
    ...overrides,
  }
  return {
    router: createIpcRouter(deps),
    vault,
    vaultFile,
    settingsFile,
    store,
    worker,
    testKey,
    listModels,
  }
}

describe('channels', () => {
  it('a channel of the contract that is not handled yet says so', async () => {
    const { router } = setup()
    const schemas = IpcRequestSchemas as Record<string, unknown>
    schemas['future:thing'] = z.undefined()
    try {
      await expect(router.handle('future:thing', undefined)).rejects.toThrow(/not available yet/)
    } finally {
      delete schemas['future:thing']
    }
  })

  it('handles everything the setup built', async () => {
    const { router } = setup()
    for (const channel of BUILT) {
      const problem = await router.handle(channel, undefined).catch((e: Error) => e.message)
      expect(String(problem)).not.toMatch(/not available yet|unknown channel/i)
    }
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

describe('keys:models', () => {
  it('lists with the stored key and returns only model names', async () => {
    const { router, vault, listModels } = setup()
    vault.set('oa', KEY)
    const reply = await router.handle('keys:models', 'oa')
    expect(reply).toEqual({ ok: true, models: ['m1', 'm2'] })
    expect(JSON.stringify(reply)).not.toContain(KEY)
    expect(listModels).toHaveBeenCalledWith(settings.providers[0], KEY)
  })

  it('explains a missing key or provider', async () => {
    const { router, listModels } = setup()
    expect(await router.handle('keys:models', 'oa')).toEqual({
      ok: false,
      error: expect.stringMatching(/no key/i),
    })
    expect(await router.handle('keys:models', 'zzz')).toEqual({
      ok: false,
      error: expect.stringMatching(/zzz/),
    })
    expect(listModels).not.toHaveBeenCalled()
  })
})

describe('settings', () => {
  it('settings:set saves and tells the worker', async () => {
    const { router, worker, store } = setup()
    await router.handle('settings:set', { providers: [], assignments: [] })
    expect(store.get()).toMatchObject({ providers: [], assignments: [] })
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

describe('source keys', () => {
  it('secrets:set stores the key in the vault, tells the worker, and replies without it', async () => {
    const { router, worker, vault, settingsFile, vaultFile } = setup()
    const reply = await router.handle('secrets:set', { id: 'core', key: KEY })
    expect(reply).toEqual({ stored: true })
    expect(worker.configChanged).toHaveBeenCalledOnce()
    expect(vault.get('source:core')).toBe(KEY)
    const status = await router.handle('secrets:status', undefined)
    expect(status).toMatchObject({
      secrets: expect.arrayContaining([
        { id: 'core', stored: true },
        { id: 'zotero', stored: false },
      ]),
      backend: 'gnome_libsecret',
    })
    expect(JSON.stringify([reply, status])).not.toContain(KEY)
    expect(JSON.stringify(await router.handle('settings:get', undefined))).not.toContain(KEY)
    for (const file of [settingsFile, vaultFile]) {
      if (fs.existsSync(file)) expect(fs.readFileSync(file, 'utf8')).not.toContain(KEY)
    }
  })

  it('needs the same consent as provider keys on a computer without key storage', async () => {
    const { router, vault, worker } = setup('basic_text')
    const request = { id: 'core', key: KEY }
    expect(await router.handle('secrets:set', request)).toEqual({
      stored: false,
      warning: 'weak_backend',
    })
    expect(vault.status()).toEqual([])
    expect(worker.configChanged).not.toHaveBeenCalled()
    expect(await router.handle('secrets:set', { ...request, allowWeak: true })).toEqual({
      stored: true,
      warning: 'weak_backend',
    })
  })

  it('can be removed', async () => {
    const { router, vault, worker } = setup()
    vault.set('source:core', KEY)
    await router.handle('secrets:delete', 'core')
    expect(vault.status()).toEqual([])
    expect(worker.configChanged).toHaveBeenCalledOnce()
  })

  it('never mix with a provider of the same name', async () => {
    const { router, vault } = setup()
    const core = { id: 'core', kind: 'openai' as const, family: 'gpt' }
    await router.handle('settings:set', { ...settings, providers: [core] })
    await router.handle('secrets:set', { id: 'core', key: 'the-source-key' })
    await router.handle('keys:set', { providerId: 'core', key: 'the-provider-key' })
    expect(vault.get('core')).toBe('the-provider-key')
    expect(vault.get('source:core')).toBe('the-source-key')
    // Removing the provider leaves the source key alone.
    await router.handle('settings:set', { ...settings, providers: [] })
    expect(vault.status()).toEqual([{ providerId: 'source:core', stored: true }])
  })

  it('a provider cannot be named so that it would get a source key', async () => {
    const { router, vault } = setup()
    vault.set('source:core', KEY)
    const trick = { id: 'source:core', kind: 'openai' as const, family: 'gpt' }
    await expect(
      router.handle('settings:set', { ...settings, providers: [trick] }),
    ).rejects.toThrow(/source:/)
    await expect(
      router.handle('keys:test', { providerId: 'source:core', modelId: 'm' }),
    ).resolves.toMatchObject({ ok: false })
    expect(vault.get('source:core')).toBe(KEY)
  })

  it('only known ids are accepted', async () => {
    const { router, vault } = setup()
    await expect(router.handle('secrets:set', { id: 'oa', key: KEY })).rejects.toThrow(
      /secrets:set/,
    )
    expect(vault.status()).toEqual([])
  })
})

describe('other settings', () => {
  it('are saved, and kept by a save that does not mention them', async () => {
    const { router } = setup()
    const app = { unpaywallEmail: 'a@b.example' }
    await router.handle('settings:set', { ...settings, app })
    await router.handle('settings:set', settings)
    expect(await router.handle('settings:get', undefined)).toEqual({ ...settings, app })
    await router.handle('settings:set', { ...settings, app: {} })
    expect(await router.handle('settings:get', undefined)).toEqual({ ...settings, app: {} })
  })

  it('the job limit is saved, and kept by a save that does not mention it', async () => {
    const { router } = setup()
    await router.handle('settings:set', { ...settings, jobConcurrency: 5 })
    await router.handle('settings:set', settings)
    expect(await router.handle('settings:get', undefined)).toEqual({
      ...settings,
      jobConcurrency: 5,
    })
    await expect(
      router.handle('settings:set', { ...settings, jobConcurrency: 99 }),
    ).rejects.toThrow(/jobConcurrency/)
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
    const { vault, settingsFile, vaultFile, worker, testKey, listModels } = setup()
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
      listModels,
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
    await router.handle('feature:call', { module: 'ideas', name: 'list', input: 1 })
    expect(worker.call.mock.calls).toEqual([
      ['jobs:list', undefined],
      ['jobs:cancel', id],
      ['audit:list', undefined],
      ['feature:call', { module: 'ideas', name: 'list', input: 1 }],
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
