import { type AuditEntry, AuditEntrySchema, type JobId, type ModuleId } from '@libre/contracts'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { coreAudit } from './db/schema'

export function writeAudit(db: BetterSQLite3Database, entry: AuditEntry): void {
  const e = AuditEntrySchema.parse(entry)
  db.insert(coreAudit)
    .values({ ...e, detail: e.detail ?? null })
    .run()
}

export interface AuditFilter {
  jobId?: JobId
  module?: ModuleId | 'core'
  action?: string
}

/** Audit entries matching every given filter field, oldest first. */
export function listAudit(db: BetterSQLite3Database, filter: AuditFilter = {}): AuditEntry[] {
  const conditions = [
    filter.jobId === undefined ? undefined : eq(coreAudit.jobId, filter.jobId),
    filter.module === undefined ? undefined : eq(coreAudit.module, filter.module),
    filter.action === undefined ? undefined : eq(coreAudit.action, filter.action),
  ]
  return db
    .select()
    .from(coreAudit)
    .where(and(...conditions))
    .orderBy(asc(coreAudit.ts), asc(sql`rowid`))
    .all()
    .map((row) => ({ ...row, jobId: row.jobId as JobId | null, detail: row.detail ?? null }))
}
