import type { ApprovalKind, AuditEntry, JobStatus, ModelRef, ModuleId } from '@libre/contracts'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/** Single row: the project's identity and search scope. Mirrors the contracts `Project`. */
export const coreProject = sqliteTable('core_project', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  topic: text('topic').notNull(),
  venue: text('venue').notNull(),
  yearFrom: integer('year_from').notNull(),
  yearTo: integer('year_to').notNull(),
  createdAt: integer('created_at').notNull(),
})

/** Mirrors the contracts `Job`. Timestamps are epoch milliseconds. */
export const coreJobs = sqliteTable(
  'core_jobs',
  {
    id: text('id').primaryKey(),
    module: text('module').$type<ModuleId>().notNull(),
    type: text('type').notNull(),
    status: text('status').$type<JobStatus>().notNull(),
    input: text('input', { mode: 'json' }).notNull(),
    checkpoint: text('checkpoint', { mode: 'json' }),
    attempts: integer('attempts').notNull().default(0),
    steps: integer('steps').notNull().default(0),
    error: text('error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** The job that started this one with `ctx.enqueue(key, ...)`, and the key it used. */
    parentJobId: text('parent_job_id'),
    parentKey: text('parent_key'),
  },
  (t) => [
    index('core_jobs_status_idx').on(t.status),
    // A key means one job per parent. Rows without a parent are null here and never collide.
    uniqueIndex('core_jobs_parent_key_uq').on(t.parentJobId, t.parentKey),
  ],
)

/** Mirrors the contracts `Approval`. One row per `(job_id, key)`. */
export const coreApprovals = sqliteTable(
  'core_approvals',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => coreJobs.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    kind: text('kind').$type<ApprovalKind>().notNull(),
    payload: text('payload', { mode: 'json' }).notNull(),
    status: text('status').$type<'pending' | 'approved' | 'edited' | 'rejected'>().notNull(),
    response: text('response', { mode: 'json' }),
    createdAt: integer('created_at').notNull(),
    respondedAt: integer('responded_at'),
  },
  (t) => [uniqueIndex('core_approvals_job_key_uq').on(t.jobId, t.key)],
)

/** Mirrors the contracts `AuditEntry`. `job_id` is not a foreign key so audit outlives its job. */
export const coreAudit = sqliteTable(
  'core_audit',
  {
    id: text('id').primaryKey(),
    ts: integer('ts').notNull(),
    actor: text('actor').$type<AuditEntry['actor']>().notNull(),
    module: text('module').$type<ModuleId | 'core'>().notNull(),
    action: text('action').notNull(),
    jobId: text('job_id'),
    model: text('model', { mode: 'json' }).$type<ModelRef>(),
    promptHash: text('prompt_hash'),
    detail: text('detail', { mode: 'json' }),
  },
  (t) => [index('core_audit_ts_idx').on(t.ts)],
)
