import type { EvidenceCell, PaperId, ScreeningDecision } from '@libre/contracts'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { lit_Evidence, lit_Screening } from './schema'

/** Save decisions, replacing an earlier row by the same side about the same paper. */
export function saveScreeningDecisions(
  db: BetterSQLite3Database,
  decisions: ScreeningDecision[],
): void {
  if (decisions.length === 0) return
  const ts = Date.now()
  for (const decision of decisions) {
    db.insert(lit_Screening)
      .values({ ...decision, ts })
      .onConflictDoUpdate({
        target: [lit_Screening.paperId, lit_Screening.by],
        set: { decision: decision.decision, reason: decision.reason, ts },
      })
      .run()
  }
}

export function listScreeningDecisions(
  db: BetterSQLite3Database,
  by?: ScreeningDecision['by'],
): ScreeningDecision[] {
  const base = db.select().from(lit_Screening)
  const rows = (by ? base.where(eq(lit_Screening.by, by)) : base).all()
  return rows.map((row) => ({
    paperId: row.paperId,
    decision: row.decision,
    reason: row.reason,
    by: row.by,
  }))
}

/** Save evidence cells, replacing the value of the same paper and column. */
export function saveEvidence(db: BetterSQLite3Database, cells: EvidenceCell[]): void {
  if (cells.length === 0) return
  for (const cell of cells) {
    db.insert(lit_Evidence)
      .values(cell)
      .onConflictDoUpdate({
        target: [lit_Evidence.paperId, lit_Evidence.column],
        set: { value: cell.value, passageId: cell.passageId, confirmed: cell.confirmed },
      })
      .run()
  }
}

/**
 * Replace the unconfirmed cells of these papers with `cells`. Confirmed cells stay, unless a cell
 * of the same paper and column replaces them. One synchronous transaction, so no other job's
 * writes land in between.
 */
export function replaceEvidence(
  db: BetterSQLite3Database,
  paperIds: readonly PaperId[],
  cells: EvidenceCell[],
): void {
  db.transaction((tx) => {
    if (paperIds.length > 0) {
      tx.delete(lit_Evidence)
        .where(and(inArray(lit_Evidence.paperId, [...paperIds]), eq(lit_Evidence.confirmed, false)))
        .run()
    }
    saveEvidence(tx, cells)
  })
}

/** The evidence table, in a stable order. `confirmedOnly` gives what other areas may read. */
export function listEvidence(db: BetterSQLite3Database, confirmedOnly = false): EvidenceCell[] {
  const rows = db
    .select()
    .from(lit_Evidence)
    .where(confirmedOnly ? eq(lit_Evidence.confirmed, true) : undefined)
    .orderBy(asc(lit_Evidence.paperId), asc(lit_Evidence.column))
    .all()
  return rows.map((row) => ({
    paperId: row.paperId,
    column: row.column,
    value: row.value,
    passageId: row.passageId,
    confirmed: row.confirmed,
  }))
}
