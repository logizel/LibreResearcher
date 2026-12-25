import type { EvidenceCell, PaperId, ScreeningDecision } from '@libre/contracts'
import { and, asc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { lit_Evidence, lit_Passages, lit_Screening } from './schema'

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
        set: {
          value: cell.value,
          passageId: cell.passageId,
          confirmed: cell.confirmed,
          quote: cell.quote ?? null,
        },
      })
      .run()
  }
}

/**
 * Save cells an agent suggests. They wait for the researcher, and a cell the researcher already
 * confirmed is never replaced.
 */
export function suggestEvidence(db: BetterSQLite3Database, cells: EvidenceCell[]): void {
  for (const cell of cells) {
    db.insert(lit_Evidence)
      .values({ ...cell, confirmed: false })
      .onConflictDoUpdate({
        target: [lit_Evidence.paperId, lit_Evidence.column],
        set: { value: cell.value, passageId: cell.passageId, quote: cell.quote ?? null },
        setWhere: eq(lit_Evidence.confirmed, false),
      })
      .run()
  }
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
    ...(row.quote !== null ? { quote: row.quote } : {}),
  }))
}

/** Remove the cells of a paper whose passage no longer exists, after its passages were replaced. */
export function dropStaleEvidence(db: BetterSQLite3Database, paperId: PaperId): void {
  const kept = new Set(
    db
      .select({ id: lit_Passages.id })
      .from(lit_Passages)
      .where(eq(lit_Passages.paperId, paperId))
      .all()
      .map((row) => row.id),
  )
  for (const cell of db
    .select()
    .from(lit_Evidence)
    .where(eq(lit_Evidence.paperId, paperId))
    .all()) {
    if (kept.has(cell.passageId)) continue
    db.delete(lit_Evidence)
      .where(and(eq(lit_Evidence.paperId, paperId), eq(lit_Evidence.column, cell.column)))
      .run()
  }
}

/**
 * The researcher confirms suggested cells: one cell, or all cells of one paper. There is no way to
 * confirm the whole table at once, as nobody reads hundreds of cells in one click. Returns how many
 * cells changed.
 */
export function confirmEvidence(
  db: BetterSQLite3Database,
  where: { paperId: PaperId; column?: EvidenceCell['column'] },
): number {
  const conditions = [eq(lit_Evidence.confirmed, false), eq(lit_Evidence.paperId, where.paperId)]
  if (where.column) conditions.push(eq(lit_Evidence.column, where.column))
  return db
    .update(lit_Evidence)
    .set({ confirmed: true })
    .where(and(...conditions))
    .run().changes
}

/** The researcher removes a wrong cell. */
export function removeEvidence(
  db: BetterSQLite3Database,
  paperId: PaperId,
  column: EvidenceCell['column'],
): void {
  db.delete(lit_Evidence)
    .where(and(eq(lit_Evidence.paperId, paperId), eq(lit_Evidence.column, column)))
    .run()
}
