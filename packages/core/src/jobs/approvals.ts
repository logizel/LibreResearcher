import {
  type Approval,
  type ApprovalId,
  ApprovalIdSchema,
  type ApprovalKind,
  type ApprovalOutcome,
  type ApprovalResponse,
  type JobId,
  newId,
} from '@libre/contracts'
import { and, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { coreApprovals } from '../db/schema'

/**
 * Thrown by `ctx.approval()` while the researcher has not answered yet. It unwinds the handler and
 * the runner parks the job in `waiting_approval`. Handlers must not catch it; if one does, the
 * runner still parks the job.
 */
export class PauseForApproval extends Error {
  readonly approvalId: ApprovalId

  constructor(approvalId: ApprovalId) {
    super(`Job is waiting for approval ${approvalId}`)
    this.name = 'PauseForApproval'
    this.approvalId = approvalId
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** What the researcher answered: an `ApprovalResponse` without its `id`. */
export type ApprovalAnswer = DistributiveOmit<ApprovalResponse, 'id'>

type ApprovalRow = typeof coreApprovals.$inferSelect

export function toApproval(row: ApprovalRow): Approval {
  return { ...row, id: row.id as ApprovalId, jobId: row.jobId as JobId }
}

export function getApproval(db: BetterSQLite3Database, id: ApprovalId): Approval | undefined {
  const row = db.select().from(coreApprovals).where(eq(coreApprovals.id, id)).get()
  return row && toApproval(row)
}

/** Returns the approval for `(jobId, key)`, inserting a pending one if there is none yet. */
export function findOrCreateApproval(
  db: BetterSQLite3Database,
  a: { jobId: JobId; key: string; kind: ApprovalKind; payload: unknown; now: number },
): { approval: Approval; created: boolean } {
  const where = and(eq(coreApprovals.jobId, a.jobId), eq(coreApprovals.key, a.key))
  const existing = db.select().from(coreApprovals).where(where).get()
  if (existing) return { approval: toApproval(existing), created: false }

  const id = ApprovalIdSchema.parse(newId('apr'))
  db.insert(coreApprovals)
    .values({
      id,
      jobId: a.jobId,
      key: a.key,
      kind: a.kind,
      payload: a.payload ?? sql`'null'`,
      status: 'pending',
      response: null,
      createdAt: a.now,
      respondedAt: null,
    })
    .run()
  const created = getApproval(db, id)
  if (!created) throw new Error(`Approval ${id} vanished after insert`)
  return { approval: created, created: true }
}

/**
 * The handler-facing outcome of a resolved approval. Approving without a value approves the
 * proposal as it was, so the outcome carries the original payload.
 */
export function outcomeOf<T>(approval: Approval): ApprovalOutcome<T> {
  // A researcher's answer (`ApprovalAnswer`) or the system's marker (`{ reason, by }`).
  const response = (approval.response ?? {}) as { value?: unknown; reason?: string }
  switch (approval.status) {
    case 'approved':
      return {
        status: 'approved',
        value: (response.value === undefined ? approval.payload : response.value) as T,
      }
    case 'edited':
      return { status: 'edited', value: response.value as T }
    case 'rejected':
      return response.reason === undefined
        ? { status: 'rejected' }
        : { status: 'rejected', reason: response.reason }
    case 'pending':
      throw new Error(`Approval ${approval.id} is still pending`)
  }
}

/** Stored as the `response` of approvals that were closed because their job was cancelled. */
export const CANCELLED_RESPONSE = { reason: 'Job cancelled', by: 'system' } as const

/** Stored as the `response` of approvals that were closed because their job failed. */
export const FAILED_RESPONSE = { reason: 'Job failed', by: 'system' } as const

/** Closes a job's pending approvals. Returns their ids. */
export function closeApprovals(
  db: BetterSQLite3Database,
  jobId: JobId,
  response: typeof CANCELLED_RESPONSE | typeof FAILED_RESPONSE,
  now: number,
): ApprovalId[] {
  const pending = and(eq(coreApprovals.jobId, jobId), eq(coreApprovals.status, 'pending'))
  const ids = db.select({ id: coreApprovals.id }).from(coreApprovals).where(pending).all()
  db.update(coreApprovals)
    .set({ status: 'rejected', response, respondedAt: now })
    .where(pending)
    .run()
  return ids.map((a) => a.id as ApprovalId)
}
