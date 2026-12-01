import type { LanguageModel, ToolSet } from 'ai'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { ComponentType } from 'react'
import { z } from 'zod'
import type { JobId } from './ids'
import type { AgentId, ApprovalKind, AuditEntry, ModelRef } from './platform'
import type { Ports } from './ports'

export const ModuleIdSchema = z.enum(['literature', 'ideas', 'writing', 'experiments'])
export type ModuleId = z.infer<typeof ModuleIdSchema>

export type ApprovalOutcome<T> =
  | { status: 'approved'; value: T }
  | { status: 'edited'; value: T }
  | { status: 'rejected'; reason?: string }

export interface ModelRegistry {
  /** `ref` is needed for audit entries, `Gap.proposedBy`, and claim-checker verdicts. */
  forAgent(agentId: AgentId): { ref: ModelRef; model: LanguageModel }[]
}

export interface JobContext {
  jobId: JobId
  db: BetterSQLite3Database
  ports: Ports
  models: ModelRegistry
  signal: AbortSignal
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
  audit(e: Omit<AuditEntry, 'id' | 'ts' | 'module' | 'jobId'>): void
}

export interface JobHandler<I> {
  type: string
  input: z.ZodType<I>
  limits?: { maxSteps?: number; maxMs?: number; maxAttempts?: number }
  run(ctx: JobContext, input: I): Promise<unknown>
}

export type ToolContext = Pick<JobContext, 'db' | 'ports' | 'jobId' | 'audit'>

/** Worker side of a feature package. */
export interface FeatureModule {
  id: ModuleId
  tablePrefix: string
  // biome-ignore lint/suspicious/noExplicitAny: handlers have different input types; core validates via each handler's own schema
  jobs: JobHandler<any>[]
  tools?: (ctx: ToolContext) => ToolSet
  providePorts?: (db: BetterSQLite3Database) => Partial<Ports>
}

/** Renderer side of a feature package. */
export interface FeatureUI {
  id: ModuleId
  nav: { label: string; path: string }[]
  routes: { path: string; Component: ComponentType }[]
}
