import {
  AgentIdSchema,
  type KeysStatus,
  type Project,
  type ProjectCreateRequest,
  type ProviderConfig,
  type RecentProject,
  type Settings,
  sharedJob,
} from '@libre/contracts'
import { familyOf } from './providers'

/** What the first run has done so far. Setup is finished when both are true. */
export interface SetupStatus {
  /** The planner has a model, and a key is stored for that model's provider. */
  model: boolean
  /** A project is open now, or one was opened before. */
  project: boolean
}

export const setupDone = (s: SetupStatus) => s.model && s.project

const storedProviders = (keys: KeysStatus) =>
  new Set(keys.keys.filter((k) => k.stored).map((k) => k.providerId))

export function setupStatus(state: {
  settings: Settings
  keys: KeysStatus
  recent: RecentProject[]
  current: Project | null
}): SetupStatus {
  const stored = storedProviders(state.keys)
  const planner = state.settings.assignments.find((a) => a.agentId === 'planner')
  return {
    model: planner?.models.some((m) => stored.has(m.providerId)) ?? false,
    project: state.current !== null || state.recent.length > 0,
  }
}

/** Asks main for everything `setupStatus` needs. */
export async function loadSetupStatus(): Promise<SetupStatus> {
  const [settings, keys, recent, current] = await Promise.all([
    window.libre.invoke('settings:get'),
    window.libre.invoke('keys:status'),
    window.libre.invoke('project:recent'),
    window.libre.invoke('project:current'),
  ])
  return setupStatus({ settings, keys, recent, current })
}

/** The provider and model the researcher picked on the first run. */
export interface FirstModel {
  kind: ProviderConfig['kind']
  /** Only for an OpenAI-compatible server. */
  baseURL?: string
  modelId: string
}

/** Where a key gets sent. The same rule as in main: a key never follows a changed destination. */
const sameDestination = (a: ProviderConfig, kind: ProviderConfig['kind'], baseURL?: string) =>
  a.kind === kind && (a.baseURL ?? '') === (baseURL ?? '')

/**
 * Adds the first-run model to the settings and gives it to every agent that cannot run yet: no
 * model, or no stored key for any of its models (keys of `replacing` do not count). Agents that can run keep their models. The claim
 * checker is left alone, because it needs two models of different families.
 *
 * A provider with the same destination is reused, so its stored key and its other agents stay.
 */
export function withFirstModel(
  settings: Settings,
  keys: KeysStatus,
  choice: FirstModel,
  /** Providers chosen earlier in the same visit: their agents move to this choice too. */
  replacing: readonly string[] = [],
): { settings: Settings; providerId: string } {
  const modelId = choice.modelId.trim()
  const baseURL = choice.kind === 'openai-compatible' ? choice.baseURL?.trim() : undefined
  if (modelId === '') throw new Error('Enter a model name.')
  if (choice.kind === 'openai-compatible' && !baseURL) {
    throw new Error('Enter the server address of your OpenAI-compatible server.')
  }

  const existing = settings.providers.find((p) => sameDestination(p, choice.kind, baseURL))
  let providerId = existing?.id ?? choice.kind
  for (let n = 2; !existing && settings.providers.some((p) => p.id === providerId); n++) {
    providerId = `${choice.kind}-${n}`
  }
  const providers = existing
    ? settings.providers
    : [
        ...settings.providers,
        {
          id: providerId,
          kind: choice.kind,
          family: familyOf(choice.kind),
          ...(baseURL ? { baseURL } : {}),
        },
      ]

  const stored = storedProviders(keys)
  const model = { providerId, modelId }
  const assignments = AgentIdSchema.options.flatMap((agentId) => {
    const current = settings.assignments.find((a) => a.agentId === agentId)
    if (agentId === 'claimChecker') return current ? [current] : []
    const runs =
      current?.models.some((m) => stored.has(m.providerId) && !replacing.includes(m.providerId)) ??
      false
    return [runs && current ? current : { agentId, models: [model] }]
  })

  return { settings: { ...settings, providers, assignments }, providerId }
}

/**
 * Adds a provider, or finds the one that already sends to the same place, so its key and agents
 * stay. Its name is the preset's (`groq`), with a number when that name is taken.
 */
export function withProvider(
  settings: Settings,
  p: { id: string; kind: ProviderConfig['kind']; baseURL?: string; family: string },
): { settings: Settings; providerId: string } {
  const baseURL = p.kind === 'openai-compatible' ? p.baseURL?.trim() : undefined
  if (p.kind === 'openai-compatible' && !baseURL) {
    throw new Error('Enter the server address of your OpenAI-compatible server.')
  }
  const existing = settings.providers.find((x) => sameDestination(x, p.kind, baseURL))
  if (existing) return { settings, providerId: existing.id }
  let providerId = p.id
  for (let n = 2; settings.providers.some((x) => x.id === providerId); n++) {
    providerId = `${p.id}-${n}`
  }
  const provider = {
    id: providerId,
    kind: p.kind,
    family: p.family,
    ...(baseURL ? { baseURL } : {}),
  }
  return { settings: { ...settings, providers: [...settings.providers, provider] }, providerId }
}

/** Whether a new project's literature plan started, and why not. */
export type PlanStart = { ok: true } | { ok: false; error: string }

/** What to tell the researcher when a new project's plan did not start. */
export const planNotStarted = (error: string) =>
  `The project was created, but its literature plan did not start (${error}). Start it with "Plan search" in Papers.`

/**
 * Creates a project, then starts its literature plan. Every new project starts with the plan.
 * If only the plan fails to start, the project still exists and the error is returned, so the
 * screen can say so; the researcher can start it again with "Plan search" in Papers.
 */
export async function createProject(
  req: ProjectCreateRequest,
): Promise<{ project: Project; plan: PlanStart }> {
  const project = await window.libre.invoke('project:create', req)
  try {
    await window.libre.invoke(
      'jobs:enqueue',
      sharedJob('literature.plan', {
        topic: project.topic,
        venue: project.venue,
        yearFrom: project.yearFrom,
        yearTo: project.yearTo,
      }),
    )
    return { project, plan: { ok: true } }
  } catch (e) {
    return { project, plan: { ok: false, error: e instanceof Error ? e.message : String(e) } }
  }
}
