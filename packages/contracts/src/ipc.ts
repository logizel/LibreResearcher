import { z } from 'zod'
import { ApprovalIdSchema, type JobId } from './ids'
import { ModuleIdSchema } from './module'
import { type Approval, type Job, ModelAssignmentsSchema } from './platform'
import type { Project } from './project'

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

export const EnqueueJobRequestSchema = z.object({
  module: ModuleIdSchema,
  type: z.string(),
  input: z.unknown(),
})
export type EnqueueJobRequest = z.infer<typeof EnqueueJobRequestSchema>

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

export type KeyTestResult = { ok: boolean; error?: string }

/** `backend` is the safeStorage backend name; `basic_text` means keys are NOT encrypted. */
export type KeysStatus = { keys: { providerId: string; stored: boolean }[]; backend: string }

/** Settings are the providers plus per-agent model assignments. No API keys, ever. */
export const SettingsSchema = ModelAssignmentsSchema
export type Settings = z.infer<typeof SettingsSchema>

/** Renderer -> main requests. Key is the channel; value is the handler signature. */
export type IpcInvoke = {
  'project:create': (req: ProjectCreateRequest) => Promise<Project>
  'project:open': (req: ProjectOpenRequest) => Promise<Project>
  'jobs:enqueue': (req: EnqueueJobRequest) => Promise<Job>
  'jobs:list': () => Promise<Job[]>
  'jobs:cancel': (jobId: JobId) => Promise<void>
  'approvals:list': () => Promise<Approval[]>
  'approvals:respond': (res: ApprovalResponse) => Promise<void>
  'keys:set': (req: KeySetRequest) => Promise<KeySetResult>
  'keys:test': (providerId: string) => Promise<KeyTestResult>
  'keys:status': () => Promise<KeysStatus>
  'settings:get': () => Promise<Settings>
  'settings:set': (settings: Settings) => Promise<void>
}

/** Main -> renderer pushes. Key is the channel; value is the payload. */
export type IpcEvents = {
  'jobs:updated': Job
  'jobs:progress': { jobId: JobId; message: string; data?: unknown }
  'approvals:created': Approval
}

export type IpcInvokeChannel = keyof IpcInvoke
export type IpcEventChannel = keyof IpcEvents
