import { type Proof, ProofIdSchema } from '@libre/contracts'
import { asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { exp_ProofAttempts, exp_Proofs } from './schema'

type Db = BetterSQLite3Database
export type ProofRow = typeof exp_Proofs.$inferSelect
export type AttemptRow = typeof exp_ProofAttempts.$inferSelect

/** One proof per prove job, with an id made from the job's, so a re-run finds its own. */
export const proofIdFor = (jobId: string) =>
  ProofIdSchema.parse(`prf_${jobId.replace(/^job_/, '')}`)

export function insertProof(db: Db, row: typeof exp_Proofs.$inferInsert): void {
  db.insert(exp_Proofs).values(row).onConflictDoNothing().run()
}

export function updateProof(
  db: Db,
  id: string,
  set: Partial<typeof exp_Proofs.$inferInsert>,
): void {
  db.update(exp_Proofs).set(set).where(eq(exp_Proofs.id, id)).run()
}

export function getProof(db: Db, id: string): ProofRow | null {
  return db.select().from(exp_Proofs).where(eq(exp_Proofs.id, id)).get() ?? null
}

export function listProofRows(db: Db): ProofRow[] {
  return db.select().from(exp_Proofs).orderBy(desc(exp_Proofs.createdAt)).all()
}

export function insertAttempt(db: Db, row: typeof exp_ProofAttempts.$inferInsert): void {
  db.insert(exp_ProofAttempts).values(row).onConflictDoNothing().run()
}

export function listAttempts(db: Db, proofId: string): AttemptRow[] {
  return db
    .select()
    .from(exp_ProofAttempts)
    .where(eq(exp_ProofAttempts.proofId, proofId))
    .orderBy(asc(exp_ProofAttempts.seq))
    .all()
}

export function toProof(row: ProofRow): Proof {
  return {
    id: ProofIdSchema.parse(row.id),
    statement: row.statement,
    theorem: row.theorem,
    statementHash: row.statementHash,
    status: row.status,
    proof: row.proof,
    axioms: row.axioms,
    reason: row.reason,
    leanVersion: row.leanVersion,
    mathlibVersion: row.mathlibVersion,
    attempts: row.attempts,
    checkedAt: row.checkedAt,
  }
}
