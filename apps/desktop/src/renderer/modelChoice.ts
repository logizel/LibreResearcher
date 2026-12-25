import {
  type AgentId,
  AgentIdSchema,
  differentFamilies,
  type ModelAssignment,
  type ModelRef,
  type ProviderConfig,
} from '@libre/contracts'

// How Settings shows model choices: one default model for every agent, a few agents with their
// own, and the claim checker, which always needs two models of different families.

/** What each agent does, in one line, so the researcher knows what an override changes. */
export const AGENT_JOBS: Record<AgentId, string> = {
  planner: 'Writes the research brief and the search queries',
  research: 'Answers questions about your papers, with sources',
  screening: 'Sorts found papers into include and exclude',
  gapFinder: 'Looks for open problems across the papers',
  ideaDebate: 'Argues for and against each idea',
  experiment: 'Writes and fixes experiment code',
  drafting: 'Writes sections of the paper',
  mockReviewer: 'Reviews the draft like a venue reviewer',
  claimChecker: 'Checks that every claim matches its source',
  prover: 'Writes Lean proofs; Lean itself decides whether they hold',
}

export type Slot = ModelRef | null

export interface ModelChoice {
  /** Used by every agent without its own model. */
  fallback: Slot
  /** Agents with their own models. The gap finder may list several. */
  own: Partial<Record<AgentId, Slot[]>>
  /** Two models of different families. */
  checker: [Slot, Slot]
}

const same = (a: Slot, b: Slot) =>
  a !== null && b !== null && a.providerId === b.providerId && a.modelId === b.modelId

const key = (m: ModelRef) => `${m.providerId}\u0000${m.modelId}`

/** Reads saved assignments: the model most agents use becomes the default. */
export function readChoice(assignments: ModelAssignment[]): ModelChoice {
  const counts = new Map<string, { ref: ModelRef; n: number }>()
  for (const a of assignments) {
    if (a.agentId === 'claimChecker' || a.models.length !== 1 || !a.models[0]) continue
    const ref = a.models[0]
    const entry = counts.get(key(ref)) ?? { ref, n: 0 }
    entry.n += a.agentId === 'planner' ? 1.5 : 1
    counts.set(key(ref), entry)
  }
  const fallback = [...counts.values()].sort((x, y) => y.n - x.n)[0]?.ref ?? null
  const own: ModelChoice['own'] = {}
  for (const a of assignments) {
    if (a.agentId === 'claimChecker') continue
    if (a.models.length === 1 && same(a.models[0] ?? null, fallback)) continue
    own[a.agentId] = [...a.models]
  }
  const checker = assignments.find((a) => a.agentId === 'claimChecker')?.models ?? []
  return { fallback, own, checker: [checker[0] ?? null, checker[1] ?? null] }
}

const filled = (slots: Slot[]): ModelRef[] =>
  slots.flatMap((m) => (m?.modelId.trim() ? [{ ...m, modelId: m.modelId.trim() }] : []))

/** Turns the choice back into one assignment per agent. Agents with no model are left out. */
export function writeChoice(choice: ModelChoice): ModelAssignment[] {
  const fallback = filled([choice.fallback])
  return AgentIdSchema.options.flatMap((agentId): ModelAssignment[] => {
    if (agentId === 'claimChecker') {
      const both = filled(choice.checker)
      return both.length === 2 ? [{ agentId, models: both }] : []
    }
    const own = filled(choice.own[agentId] ?? [])
    const models = own.length > 0 ? own : fallback
    return models.length > 0 ? [{ agentId, models }] : []
  })
}

/** What is wrong with the claim checker's pair, if anything. */
export function checkerProblem(choice: ModelChoice, providers: ProviderConfig[]): string | null {
  const both = filled(choice.checker)
  if (both.length === 0) return null
  if (both.length === 1) return 'Pick a second model, or the claim checker cannot run.'
  if (!differentFamilies(both[0] as ModelRef, both[1] as ModelRef, providers)) {
    return 'The two models must be of different families, such as gpt and claude. On OpenRouter, Kilo or Groq, pick models of two makers.'
  }
  return null
}
