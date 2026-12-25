import { z } from 'zod'
import { ApprovalIdSchema, JobIdSchema } from './ids'
import { ModuleIdSchema } from './module'

export const AgentIdSchema = z.enum([
  'planner',
  'research',
  'screening',
  'gapFinder',
  'ideaDebate',
  'experiment',
  'drafting',
  'mockReviewer',
  'claimChecker',
  'prover',
])
export type AgentId = z.infer<typeof AgentIdSchema>

/** What the Settings screen calls each agent. */
export const AGENT_LABELS: Record<AgentId, string> = {
  planner: 'Planner',
  research: 'Research',
  screening: 'Screening',
  gapFinder: 'Gap finder',
  ideaDebate: 'Idea debate',
  experiment: 'Experiment',
  drafting: 'Drafting',
  mockReviewer: 'Mock reviewers',
  claimChecker: 'Claim checker',
  prover: 'Prover',
}

export const ProviderConfigSchema = z.object({
  id: z.string(),
  kind: z.enum(['openai', 'anthropic', 'google', 'openai-compatible']),
  baseURL: z.string().optional(),
  /** Model family (e.g. "gpt", "claude"). The claim checker needs two; see `differentFamilies`. */
  family: z.string(),
})
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>

export const ModelRefSchema = z.object({ providerId: z.string(), modelId: z.string() })
export type ModelRef = z.infer<typeof ModelRefSchema>

/** Servers that offer models of many makers, with ids that start with the maker's name. */
const GATEWAY_HOSTS = new Set(['openrouter.ai', 'api.kilo.ai', 'api.groq.com'])
/** First parts of an id that do not say who made the model: routers and anonymous previews. */
const NOT_A_MAKER = new Set(['kilo-auto', 'openrouter', 'stealth'])

/** Who made a gateway's model: "nvidia" for "nvidia/nemotron:free". Null when it is not known. */
function makerOf(provider: ProviderConfig, modelId: string): string | null {
  let host: string
  try {
    host = new URL(provider.baseURL ?? '').hostname
  } catch {
    return null
  }
  const maker = modelId
    .trim()
    .toLowerCase()
    .match(/^~?([^/]+)\/./)?.[1]
  return maker && GATEWAY_HOSTS.has(host) && !NOT_A_MAKER.has(maker) ? maker : null
}

/**
 * Whether two models can check each other: their providers have different families, or they are
 * models of two known makers on a gateway. A maker may still have built on another one's model,
 * which an id does not show.
 */
export function differentFamilies(a: ModelRef, b: ModelRef, providers: ProviderConfig[]): boolean {
  const pa = providers.find((p) => p.id === a.providerId)
  const pb = providers.find((p) => p.id === b.providerId)
  if (!pa || !pb) return false
  if (pa.family !== pb.family) return true
  const makerA = makerOf(pa, a.modelId)
  const makerB = makerOf(pb, b.modelId)
  return makerA !== null && makerB !== null && makerA !== makerB
}

export const ModelAssignmentSchema = z
  .object({ agentId: AgentIdSchema, models: z.array(ModelRefSchema) })
  .superRefine((a, ctx) => {
    if (a.agentId === 'claimChecker' && a.models.length !== 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['models'],
        message: 'claimChecker needs exactly 2 models',
      })
    }
    if (a.agentId === 'gapFinder' && a.models.length < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['models'],
        message: 'gapFinder needs at least 1 model',
      })
    }
  })
export type ModelAssignment = z.infer<typeof ModelAssignmentSchema>

export const ModelAssignmentsSchema = z
  .object({
    providers: z.array(ProviderConfigSchema),
    assignments: z.array(ModelAssignmentSchema),
  })
  .superRefine((cfg, ctx) => {
    const known = new Set(cfg.providers.map((p) => p.id))
    const seen = new Set<string>()
    cfg.assignments.forEach((a, i) => {
      if (seen.has(a.agentId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['assignments', i, 'agentId'],
          message: `duplicate assignment for agent "${a.agentId}"`,
        })
      }
      seen.add(a.agentId)

      for (const [j, m] of a.models.entries()) {
        if (!known.has(m.providerId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['assignments', i, 'models', j, 'providerId'],
            message: `unknown provider "${m.providerId}"`,
          })
        }
      }
      const [first, second] = a.models
      if (
        a.agentId === 'claimChecker' &&
        a.models.length === 2 &&
        first &&
        second &&
        known.has(first.providerId) &&
        known.has(second.providerId) &&
        !differentFamilies(first, second, cfg.providers)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['assignments', i, 'models'],
          message: 'claimChecker models must be of different families',
        })
      }
    })
  })
export type ModelAssignments = z.infer<typeof ModelAssignmentsSchema>

export const JobStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_approval',
  'succeeded',
  'failed',
  'cancelled',
])
export type JobStatus = z.infer<typeof JobStatusSchema>

export const JobSchema = z.object({
  id: JobIdSchema,
  /** The job that started this one, if a job did. */
  parentJobId: JobIdSchema.nullish(),
  module: ModuleIdSchema,
  type: z.string(),
  status: JobStatusSchema,
  input: z.unknown(),
  checkpoint: z.unknown().nullable(),
  attempts: z.number().int(),
  steps: z.number().int(),
  error: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type Job = z.infer<typeof JobSchema>

export const ApprovalKindSchema = z.enum([
  'plan',
  'screened_papers',
  'chosen_gap',
  'experiment_setup',
  'theorem',
  'submission',
  'generic',
])
export type ApprovalKind = z.infer<typeof ApprovalKindSchema>

export const ApprovalSchema = z.object({
  id: ApprovalIdSchema,
  jobId: JobIdSchema,
  key: z.string(),
  kind: ApprovalKindSchema,
  payload: z.unknown(),
  status: z.enum(['pending', 'approved', 'edited', 'rejected']),
  response: z.unknown().nullable(),
  createdAt: z.number(),
  respondedAt: z.number().nullable(),
})
export type Approval = z.infer<typeof ApprovalSchema>

export const AuditEntrySchema = z.object({
  id: z.string(),
  ts: z.number(),
  actor: z.enum(['agent', 'researcher', 'system']),
  module: z.union([ModuleIdSchema, z.literal('core')]),
  action: z.string(),
  jobId: JobIdSchema.nullable(),
  model: ModelRefSchema.nullable(),
  promptHash: z.string().nullable(),
  detail: z.unknown(),
})
export type AuditEntry = z.infer<typeof AuditEntrySchema>
