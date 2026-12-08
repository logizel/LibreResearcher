import type { LanguageModel, ToolSet } from 'ai'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { ComponentType } from 'react'
import { z } from 'zod'
import type { JobId } from './ids'
import type { ApprovalResponse } from './ipc'
import type { AgentId, Approval, ApprovalKind, AuditEntry, ModelRef } from './platform'
import type { Ports } from './ports'
import type { AppSettings, SecretId } from './sources'

/** `test` is the desktop app's own test module. It never exists in a packaged app. */
export const ModuleIdSchema = z.enum(['literature', 'ideas', 'writing', 'experiments', 'test'])
export type ModuleId = z.infer<typeof ModuleIdSchema>

export type ApprovalOutcome<T> =
  | { status: 'approved'; value: T }
  | { status: 'edited'; value: T }
  | { status: 'rejected'; reason?: string }

export interface ModelRegistry {
  /** `ref` is needed for audit entries, `Gap.proposedBy`, and claim-checker verdicts. */
  forAgent(agentId: AgentId): { ref: ModelRef; model: LanguageModel }[]
}

/** What all worker code of an area may use, in a job, in a query and while providing ports. */
export interface BaseContext {
  /** Works for as long as the project is open, also after a job's run has ended. */
  db: BetterSQLite3Database
  models: ModelRegistry
  /** The open project's folder. */
  projectDir: string
  /** The app's own folder, shared by all projects, for downloaded models and tools. */
  dataDir: string
  /** Settings that are not about models. Read it when you need it: the researcher can change it. */
  readonly settings: AppSettings
  /** A source key from the vault, or null if none is stored. Never store it or show it. */
  secret(id: SecretId): string | null
}

/** What `providePorts` gets. */
export type PortsContext = BaseContext

/** What jobs and queries share. */
export interface WorkContext extends BaseContext {
  ports: Ports
  /** Aborted when the work must stop. Pass it to everything that can be cancelled. */
  signal: AbortSignal
  /** Tells open screens that this area's data changed, so they load it again. */
  dataChanged(topic?: string): void
}

/** A request to start a job. `sharedJob()` makes one for a job of another area. */
export interface EnqueueRequest {
  module: ModuleId
  type: string
  input: unknown
}

/**
 * What a job handler gets. A member that is added later must be optional at first: see
 * docs/team/workflow.md, "Changing a contract".
 */
export interface JobContext extends WorkContext {
  jobId: JobId
  progress(message: string, data?: unknown): void
  /** Counts one step against the job's `maxSteps` limit. */
  step(): void
  getCheckpoint<T>(): T | null
  checkpoint(value: unknown): void
  /**
   * Asks the researcher. Returns the outcome once answered. While the approval is still pending,
   * core throws an internal pause signal that unwinds the handler and parks the job in
   * `waiting_approval`; handlers must not catch it. The job re-runs from its checkpoint after the
   * answer, and the same `key` returns the stored outcome.
   */
  approval<T>(key: string, kind: ApprovalKind, payload: unknown): ApprovalOutcome<T>
  /**
   * Starts another job, of this area or another, and returns its id. A handler runs again from the
   * top, so `key` names the request: the same `key` in the same job always means the same new job.
   */
  enqueue(key: string, request: EnqueueRequest): JobId
  audit(e: Omit<AuditEntry, 'id' | 'ts' | 'module' | 'jobId'>): void
}

export interface JobHandler<I> {
  type: string
  input: z.ZodType<I>
  limits?: { maxSteps?: number; maxMs?: number; maxAttempts?: number }
  run(ctx: JobContext, input: I): Promise<unknown>
}

/** What a tool may use. A `JobContext` is one, so a handler can call `module.tools(ctx)`. */
export type ToolContext = Pick<
  JobContext,
  | 'db'
  | 'ports'
  | 'jobId'
  | 'audit'
  | 'models'
  | 'signal'
  | 'step'
  | 'projectDir'
  | 'dataDir'
  | 'secret'
  | 'settings'
>

/** What a query gets. A member that is added later must be optional at first. */
export interface QueryContext extends WorkContext {
  /**
   * Reads a file inside the project folder, such as `pdfs/a.pdf`. Paths that lead out of the folder
   * are refused.
   */
  readFile(path: string): Promise<Uint8Array>
  audit(e: Omit<AuditEntry, 'id' | 'ts' | 'module' | 'jobId'>): void
}

/**
 * A function a screen can call, with `featureCall` or `useFeatureCall` from `@libre/ui`. Queries do
 * not wait behind jobs. They may write to the module's own tables.
 */
export interface QueryHandler<I> {
  input: z.ZodType<I>
  /** Time limit. 30 seconds if left out. */
  maxMs?: number
  /** The result must be plain data. `Uint8Array` is fine. */
  run(ctx: QueryContext, input: I): unknown
}

/** Worker side of a feature package. */
export interface FeatureModule {
  id: ModuleId
  tablePrefix: string
  // biome-ignore lint/suspicious/noExplicitAny: handlers have different input types; core validates via each handler's own schema
  jobs: JobHandler<any>[]
  /** By name, such as `papers.list`. Screens call them with the module's id and this name. */
  // biome-ignore lint/suspicious/noExplicitAny: as for jobs
  queries?: Record<string, QueryHandler<any>>
  tools?: (ctx: ToolContext) => ToolSet
  providePorts?: (ctx: PortsContext) => Partial<Ports>
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** The researcher's answer to an approval: an `ApprovalResponse` without its `id`. */
export type ApprovalAnswer = DistributiveOmit<ApprovalResponse, 'id'>

/** What an approval view gets. See `FeatureUI.approvals`. */
export interface ApprovalViewProps {
  /** A pending approval of one of the module's own jobs. */
  approval: Approval
  /** Sends the answer. The app adds the id and ignores a second click. */
  onRespond: (answer: ApprovalAnswer) => void
  /** Opens a screen in a tab, such as `/ideas`. */
  open?: (path: string) => void
}

/** Renderer side of a feature package. */
export interface FeatureUI {
  id: ModuleId
  nav: { label: string; path: string }[]
  routes: { path: string; Component: ComponentType }[]
  /** Shown as a "Run demo" button on the Jobs screen. Leave it out when there is no demo job. */
  demo?: { label: string; type: string; input: unknown }
  /**
   * How the module's own approvals look in the Assistant and the Inbox, by kind. A view shows
   * what the agent proposes and answers it in place, such as a list of gaps to pick from. It is
   * used only for approvals of this module's jobs. Without one, the app shows the payload as JSON.
   */
  approvals?: Partial<Record<ApprovalKind, ComponentType<ApprovalViewProps>>>
}
