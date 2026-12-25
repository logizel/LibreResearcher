import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { type FinalCheck, wr_Signoffs } from './schema'

/** What the researcher accepted in the final checks: the key of each item, and their reason. */
export function loadAccepted(db: BetterSQLite3Database): Map<string, string> {
  return new Map(
    db
      .select({ key: wr_Signoffs.key, reason: wr_Signoffs.reason })
      .from(wr_Signoffs)
      .all()
      .map((row) => [row.key, row.reason]),
  )
}

export function saveAccepted(
  db: BetterSQLite3Database,
  row: { key: string; check: FinalCheck['check']; text: string; reason: string },
): void {
  db.insert(wr_Signoffs)
    .values({ ...row, createdAt: Date.now() })
    .onConflictDoUpdate({ target: wr_Signoffs.key, set: { reason: row.reason } })
    .run()
}
