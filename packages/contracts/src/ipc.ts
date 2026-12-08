import { z } from 'zod'
import { ApprovalIdSchema, type JobId, JobIdSchema } from './ids'
import { type ModuleId, ModuleIdSchema } from './module'
import { type Approval, type AuditEntry, type Job, ModelAssignmentsSchema } from './platform'
import type { Project } from './project'
import { AppSettingsSchema, SECRET_VAULT_PREFIX, type SecretId, SecretIdSchema } from './sources'

export const ProjectCreateRequestSchema = z.object({
  /** Folder that will hold project.sqlite, pdfs/ and experiments/. */
  dir: z.string(),
  name: z.string(),
  topic: z.string(),
  venue: z.string(),
  yearFrom: z.number().int(),
  yearTo: z.number().int(),
})
export type ProjectCreateRequest = z.infer<typeof ProjectCreateRequestSchema>

export const ProjectOpenRequestSchema = z.object({ dir: z.string() })
export type ProjectOpenRequest = z.infer<typeof ProjectOpenRequestSchema>

/** The folder the researcher picked, or null if they closed the dialog. */
export const ProjectPickDirResultSchema = z.string().nullable()
export type ProjectPickDirResult = z.infer<typeof ProjectPickDirResultSchema>

export const RecentProjectSchema = z.object({ dir: z.string(), name: z.string() })
export type RecentProject = z.infer<typeof RecentProjectSchema>

export const EnqueueJobRequestSchema = z.object({
  module: ModuleIdSchema,
  type: z.string(),
  input: z.unknown(),
})
export type EnqueueJobRequest = z.infer<typeof EnqueueJobRequestSchema>

/** Calls a query of a feature module. See `FeatureModule.queries`. */
export const FeatureCallRequestSchema = z.object({
  module: ModuleIdSchema,
  name: z.string(),
  input: z.unknown().optional(),
})
export type FeatureCallRequest = z.infer<typeof FeatureCallRequestSchema>

export const ApprovalResponseSchema = z.discriminatedUnion('decision', [
  z.object({
    id: ApprovalIdSchema,
    decision: z.literal('approved'),
    value: z.unknown().optional(),
  }),
  z.object({ id: ApprovalIdSchema, decision: z.literal('edited'), value: z.unknown() }),
  z.object({
    id: ApprovalIdSchema,
    decision: z.literal('rejected'),
    reason: z.string().optional(),
  }),
])
export type ApprovalResponse = z.infer<typeof ApprovalResponseSchema>

/** `allowWeak` is sent only after the researcher confirmed storing the key without real encryption. */
export const KeySetRequestSchema = z.object({
  providerId: z.string(),
  key: z.string(),
  allowWeak: z.boolean().optional(),
})
export type KeySetRequest = z.infer<typeof KeySetRequestSchema>

/**
 * `stored: false` with `warning: 'weak_backend'` means nothing was saved: the backend does not
 * really encrypt, so the UI must ask the researcher and retry with `allowWeak: true`.
 */
export const KeySetResultSchema = z.object({
  stored: z.boolean(),
  warning: z.literal('weak_backend').optional(),
})
export type KeySetResult = z.infer<typeof KeySetResultSchema>

/** Testing a key makes one tiny call, so it needs a model to call. */
export const KeyTestRequestSchema = z.object({ providerId: z.string(), modelId: z.string() })
export type KeyTestRequest = z.infer<typeof KeyTestRequestSchema>

export type KeyTestResult = { ok: boolean; error?: string }

/** The models a provider offers, read with its stored key. `error` says why there is no list. */
export type KeyModelsResult = { ok: true; models: string[] } | { ok: false; error: string }

/** `backend` is the safeStorage backend name; `basic_text` means keys are NOT encrypted. */
export type KeysStatus = { keys: { providerId: string; stored: boolean }[]; backend: string }

/** Stores a source key, such as the CORE key. Same rules as `keys:set`. */
export const SecretSetRequestSchema = z.object({
  id: SecretIdSchema,
  key: z.string(),
  allowWeak: z.boolean().optional(),
})
export type SecretSetRequest = z.infer<typeof SecretSetRequestSchema>

/** Which source keys are stored. Never the keys themselves. */
export type SecretsStatus = { secrets: { id: SecretId; stored: boolean }[]; backend: string }

/** How many jobs of the open project run at the same time when the researcher has not chosen. */
export const DEFAULT_JOB_CONCURRENCY = 3
/** The most jobs the researcher may let run at the same time. */
export const MAX_JOB_CONCURRENCY = 8

/** Providers, models per agent, and `app` (everything else). No API keys, ever. */
export const SettingsSchema = ModelAssignmentsSchema.safeExtend({
  /** Left out by an older settings file. `settings:set` without it keeps what is stored. */
  app: AppSettingsSchema.optional(),
  /**
   * How many jobs of the open project may run at the same time. `DEFAULT_JOB_CONCURRENCY` if left
   * out. `settings:set` without it keeps what is stored.
   */
  jobConcurrency: z.number().int().min(1).max(MAX_JOB_CONCURRENCY).optional(),
}).superRefine((settings, ctx) => {
  settings.providers.forEach((p, i) => {
    if (p.id.startsWith(SECRET_VAULT_PREFIX)) {
      ctx.addIssue({
        code: 'custom',
        path: ['providers', i, 'id'],
        message: `a provider name must not start with "${SECRET_VAULT_PREFIX}"`,
      })
    }
  })
})
export type Settings = z.infer<typeof SettingsSchema>

/** Renderer -> main requests. Key is the channel; value is the handler signature. */
export type IpcInvoke = {
  'project:create': (req: ProjectCreateRequest) => Promise<Project>
  'project:open': (req: ProjectOpenRequest) => Promise<Project>
  /** Opens the native folder dialog. */
  'project:pickDir': () => Promise<ProjectPickDirResult>
  /** Most recently opened first. */
  'project:recent': () => Promise<RecentProject[]>
  /** The open project, or null if none is open. */
  'project:current': () => Promise<Project | null>
  'jobs:enqueue': (req: EnqueueJobRequest) => Promise<Job>
  'jobs:list': () => Promise<Job[]>
  'jobs:cancel': (jobId: JobId) => Promise<void>
  'approvals:list': () => Promise<Approval[]>
  'approvals:respond': (res: ApprovalResponse) => Promise<void>
  /** The open project's audit log, oldest first. */
  'audit:list': () => Promise<AuditEntry[]>
  /**
   * The newest progress messages of each job of the open project, oldest first, as main saw them
   * since the project opened. A window that loads again uses it to show what running jobs are doing.
   */
  'jobs:progressLog': () => Promise<Record<string, Array<IpcEvents['jobs:progress']>>>
  /** Answers with whatever the query returned. Binary data arrives as `Uint8Array`. */
  'feature:call': (req: FeatureCallRequest) => Promise<unknown>
  'keys:set': (req: KeySetRequest) => Promise<KeySetResult>
  'keys:test': (req: KeyTestRequest) => Promise<KeyTestResult>
  /** The model ids of a provider, from its own list, read with the stored key. */
  'keys:models': (providerId: string) => Promise<KeyModelsResult>
  'keys:status': () => Promise<KeysStatus>
  'secrets:set': (req: SecretSetRequest) => Promise<KeySetResult>
  'secrets:delete': (id: SecretId) => Promise<void>
  'secrets:status': () => Promise<SecretsStatus>
  'settings:get': () => Promise<Settings>
  'settings:set': (settings: Settings) => Promise<void>
}

/** Main -> renderer pushes. Key is the channel; value is the payload. */
export type IpcEvents = {
  /** Another project is open now, or none is. `reason` says why a project is no longer open. */
  'project:changed': { project: Project | null; reason?: string }
  'jobs:updated': Job
  'jobs:progress': { jobId: JobId; message: string; data?: unknown }
  /** A new approval is waiting for the researcher. */
  'approvals:created': Approval
  /** An approval was answered, or closed because its job was cancelled or failed. */
  'approvals:updated': Approval
  /** A module's data changed, so screens that show it should load it again. */
  'data:changed': { module: ModuleId; topic?: string }
}

export type IpcInvokeChannel = keyof IpcInvoke
export type IpcEventChannel = keyof IpcEvents

const NoArgument = z.undefined()

/** Validates each request in main before it is handled. One schema per channel. */
export const IpcRequestSchemas = {
  'project:create': ProjectCreateRequestSchema,
  'project:open': ProjectOpenRequestSchema,
  'project:pickDir': NoArgument,
  'project:recent': NoArgument,
  'project:current': NoArgument,
  'jobs:enqueue': EnqueueJobRequestSchema,
  'jobs:list': NoArgument,
  'jobs:cancel': JobIdSchema,
  'approvals:list': NoArgument,
  'approvals:respond': ApprovalResponseSchema,
  'audit:list': NoArgument,
  'jobs:progressLog': NoArgument,
  'feature:call': FeatureCallRequestSchema,
  'keys:set': KeySetRequestSchema,
  'keys:test': KeyTestRequestSchema,
  'keys:models': z.string(),
  'keys:status': NoArgument,
  'secrets:set': SecretSetRequestSchema,
  'secrets:delete': SecretIdSchema,
  'secrets:status': NoArgument,
  'settings:get': NoArgument,
  'settings:set': SettingsSchema,
} satisfies Record<IpcInvokeChannel, z.ZodType>
