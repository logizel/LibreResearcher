import {
  type KeysStatus,
  type Project,
  type ProjectId,
  type Settings,
  SettingsSchema,
  sharedJob,
} from '@libre/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createProject,
  setupDone,
  setupStatus,
  withFirstModel,
  withProvider,
} from '../src/renderer/setup'

const keys = (...stored: string[]): KeysStatus => ({
  keys: stored.map((providerId) => ({ providerId, stored: true })),
  backend: 'gnome_libsecret',
})
const empty: Settings = { providers: [], assignments: [] }
const openai = { id: 'openai', kind: 'openai', family: 'gpt' } as const
const project: Project = {
  id: 'prj_00000000-0000-4000-8000-000000000001' as ProjectId,
  name: 'Sparse attention',
  topic: 'sparse attention for long documents',
  venue: 'ACL',
  yearFrom: 2021,
  yearTo: 2025,
  createdAt: 1,
}

describe('setupStatus', () => {
  const base = { settings: empty, keys: keys(), recent: [], current: null }

  it('needs a model and a project on a fresh install', () => {
    const status = setupStatus(base)
    expect(status).toEqual({ model: false, project: false })
    expect(setupDone(status)).toBe(false)
  })

  it('counts the model only when the planner’s provider has a stored key', () => {
    const settings: Settings = {
      providers: [openai],
      assignments: [{ agentId: 'planner', models: [{ providerId: 'openai', modelId: 'm' }] }],
    }
    expect(setupStatus({ ...base, settings }).model).toBe(false)
    expect(setupStatus({ ...base, settings, keys: keys('openai') }).model).toBe(true)
    // A key alone is not enough: the planner needs a model.
    expect(
      setupStatus({ ...base, settings: { ...settings, assignments: [] }, keys: keys('openai') })
        .model,
    ).toBe(false)
  })

  it('counts a project that is open now or was opened before', () => {
    expect(setupStatus({ ...base, current: project }).project).toBe(true)
    expect(setupStatus({ ...base, recent: [{ dir: '/p', name: 'p' }] }).project).toBe(true)
  })
})

describe('withFirstModel', () => {
  it('adds the provider and gives the model to every agent except the claim checker', () => {
    const { settings, providerId } = withFirstModel(empty, keys(), {
      kind: 'anthropic',
      modelId: ' some-model ',
    })
    expect(providerId).toBe('anthropic')
    expect(settings.providers).toEqual([{ id: 'anthropic', kind: 'anthropic', family: 'claude' }])
    const model = [{ providerId: 'anthropic', modelId: 'some-model' }]
    expect(settings.assignments).toEqual([
      { agentId: 'planner', models: model },
      { agentId: 'research', models: model },
      { agentId: 'screening', models: model },
      { agentId: 'gapFinder', models: model },
      { agentId: 'ideaDebate', models: model },
      { agentId: 'experiment', models: model },
      { agentId: 'drafting', models: model },
      { agentId: 'mockReviewer', models: model },
      { agentId: 'prover', models: model },
    ])
    expect(() => SettingsSchema.parse(settings)).not.toThrow()
  })

  it('keeps agents that can already run, and other settings', () => {
    const anthropic = { id: 'anthropic', kind: 'anthropic', family: 'claude' } as const
    const before: Settings = {
      providers: [anthropic, openai],
      assignments: [
        { agentId: 'drafting', models: [{ providerId: 'anthropic', modelId: 'a' }] },
        { agentId: 'research', models: [{ providerId: 'openai', modelId: 'no-key' }] },
        {
          agentId: 'claimChecker',
          models: [
            { providerId: 'anthropic', modelId: 'a' },
            { providerId: 'openai', modelId: 'b' },
          ],
        },
      ],
      app: { unpaywallEmail: 'me@example.org' },
      jobConcurrency: 5,
    }
    const { settings } = withFirstModel(before, keys('anthropic'), {
      kind: 'google',
      modelId: 'g',
    })
    const byAgent = Object.fromEntries(settings.assignments.map((a) => [a.agentId, a.models]))
    expect(byAgent.drafting).toEqual([{ providerId: 'anthropic', modelId: 'a' }])
    // Its provider has no key, so it could not run: it gets the new model.
    expect(byAgent.research).toEqual([{ providerId: 'google', modelId: 'g' }])
    expect(byAgent.claimChecker).toEqual(before.assignments[2]?.models)
    expect(settings.app).toEqual(before.app)
    expect(settings.jobConcurrency).toBe(5)
    expect(() => SettingsSchema.parse(settings)).not.toThrow()
  })

  it('reuses a provider with the same destination, so its key stays', () => {
    const before: Settings = { providers: [{ ...openai, id: 'work' }], assignments: [] }
    const { settings, providerId } = withFirstModel(before, keys(), {
      kind: 'openai',
      modelId: 'm',
    })
    expect(providerId).toBe('work')
    expect(settings.providers).toEqual(before.providers)
  })

  it('picks a free name when the usual one is taken by another destination', () => {
    const before: Settings = {
      providers: [
        { id: 'openai-compatible', kind: 'openai-compatible', family: '', baseURL: 'http://a' },
      ],
      assignments: [],
    }
    const { settings, providerId } = withFirstModel(before, keys(), {
      kind: 'openai-compatible',
      baseURL: ' http://b ',
      modelId: 'm',
    })
    expect(providerId).toBe('openai-compatible-2')
    expect(settings.providers[1]).toEqual({
      id: 'openai-compatible-2',
      kind: 'openai-compatible',
      family: '',
      baseURL: 'http://b',
    })
  })

  it('moves agents off providers chosen earlier in the same visit', () => {
    const first = withFirstModel(empty, keys(), { kind: 'openai', modelId: 'wrong' })
    // The first key was stored but its test failed; the researcher picks another provider.
    const second = withFirstModel(
      first.settings,
      keys('openai'),
      { kind: 'google', modelId: 'g' },
      [first.providerId],
    )
    const planner = second.settings.assignments.find((a) => a.agentId === 'planner')
    expect(planner?.models).toEqual([{ providerId: 'google', modelId: 'g' }])
    // Without that list, the agents would stay with the first provider, as it has a key.
    const kept = withFirstModel(first.settings, keys('openai'), { kind: 'google', modelId: 'g' })
    expect(kept.settings.assignments.find((a) => a.agentId === 'planner')?.models).toEqual([
      { providerId: 'openai', modelId: 'wrong' },
    ])
  })

  it('rejects a missing model name or server address', () => {
    expect(() => withFirstModel(empty, keys(), { kind: 'openai', modelId: ' ' })).toThrow(
      'Enter a model name.',
    )
    expect(() =>
      withFirstModel(empty, keys(), { kind: 'openai-compatible', baseURL: ' ', modelId: 'm' }),
    ).toThrow(/server address/)
  })

  it('ignores a server address for a provider type that has none', () => {
    const { settings } = withFirstModel(empty, keys(), {
      kind: 'openai',
      baseURL: 'http://left-over',
      modelId: 'm',
    })
    expect(settings.providers).toEqual([openai])
  })
})

describe('createProject', () => {
  const invoke = vi.fn()
  vi.stubGlobal('window', { libre: { invoke } })
  afterEach(() => invoke.mockReset())

  const req = {
    dir: '/projects/sparse',
    name: project.name,
    topic: project.topic,
    venue: project.venue,
    yearFrom: project.yearFrom,
    yearTo: project.yearTo,
  }

  it('creates the project, then starts its literature plan from the stored project', async () => {
    invoke.mockImplementation(async (channel: string) =>
      channel === 'project:create' ? project : {},
    )
    expect(await createProject(req)).toEqual({ project, plan: { ok: true } })
    expect(invoke.mock.calls).toEqual([
      ['project:create', req],
      [
        'jobs:enqueue',
        sharedJob('literature.plan', {
          topic: project.topic,
          venue: project.venue,
          yearFrom: project.yearFrom,
          yearTo: project.yearTo,
        }),
      ],
    ])
  })

  it('reports a plan that did not start, but keeps the project', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'project:create') return project
      throw new Error('The worker is busy')
    })
    expect(await createProject(req)).toEqual({
      project,
      plan: { ok: false, error: 'The worker is busy' },
    })
  })

  it('starts no plan when the project could not be created', async () => {
    invoke.mockRejectedValue(new Error('There is already a project in /projects/sparse.'))
    await expect(createProject(req)).rejects.toThrow('already a project')
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})

describe('withProvider', () => {
  const groq = {
    id: 'groq',
    kind: 'openai-compatible' as const,
    baseURL: 'https://api.groq.com/openai/v1',
    family: 'llama',
  }
  it('adds a provider under its preset name, and reuses one with the same address', () => {
    const first = withProvider({ providers: [], assignments: [] }, groq)
    expect(first.providerId).toBe('groq')
    expect(first.settings.providers).toEqual([groq])
    const again = withProvider(first.settings, { ...groq, id: 'other' })
    expect(again.providerId).toBe('groq')
    expect(again.settings).toBe(first.settings)
  })

  it('numbers a taken name, and needs an address for a server', () => {
    const taken = { providers: [{ ...groq, baseURL: 'http://elsewhere/v1' }], assignments: [] }
    expect(withProvider(taken, groq).providerId).toBe('groq-2')
    expect(() =>
      withProvider({ providers: [], assignments: [] }, { ...groq, baseURL: ' ' }),
    ).toThrow(/server address/)
  })
})
