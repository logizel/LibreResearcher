import type { ArgumentMap, Gap, GapId } from '@libre/contracts'
import { desc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { Novelty } from '../types'
import { type GapReview, idea_Choice, idea_Debates, idea_Gaps } from './schema'

export type StoredGap = Gap & { score: number | null; reviews: GapReview[]; jobId: string }

type GapRow = typeof idea_Gaps.$inferSelect

function gapFromRow(row: GapRow): StoredGap {
  return {
    id: row.id,
    kind: row.kind,
    description: row.description,
    evidence: row.evidence,
    proposedBy: row.proposedBy,
    score: row.score,
    reviews: row.reviews,
    jobId: row.jobId,
  }
}

/** Every gap, best reviewed first. */
export function listStoredGaps(db: BetterSQLite3Database): StoredGap[] {
  return db
    .select()
    .from(idea_Gaps)
    .orderBy(desc(idea_Gaps.score), desc(idea_Gaps.createdAt))
    .all()
    .map(gapFromRow)
}

export function getStoredGaps(db: BetterSQLite3Database, ids: GapId[]): StoredGap[] {
  if (ids.length === 0) return []
  const rows = db.select().from(idea_Gaps).where(inArray(idea_Gaps.id, ids)).all()
  const byId = new Map(rows.map((row) => [row.id, gapFromRow(row)]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** The contracts shape, without the reviews: what other areas see through the port. */
export function toGap(gap: StoredGap): Gap {
  const { score: _s, reviews: _r, jobId: _j, ...plain } = gap
  return plain
}

export function saveGaps(
  db: BetterSQLite3Database,
  jobId: string,
  gaps: (Gap & { reviews: GapReview[]; score: number | null })[],
): void {
  const now = Date.now()
  for (const gap of gaps) {
    db.insert(idea_Gaps)
      .values({ ...gap, jobId, createdAt: now })
      .onConflictDoUpdate({
        target: idea_Gaps.id,
        set: { reviews: gap.reviews, score: gap.score },
      })
      .run()
  }
}

export function saveDebate(
  db: BetterSQLite3Database,
  jobId: string,
  map: ArgumentMap,
  novelty: Novelty,
): void {
  const priorWork = novelty.matches.map((m) => (m.cite ? `${m.title} (${m.cite})` : m.title))
  db.insert(idea_Debates)
    .values({ gapId: map.gapId, map, priorWork, novelty, jobId, createdAt: Date.now() })
    .onConflictDoUpdate({ target: idea_Debates.gapId, set: { map, priorWork, novelty, jobId } })
    .run()
}

export function listDebates(
  db: BetterSQLite3Database,
): { map: ArgumentMap; priorWork: string[]; novelty: Novelty | null; jobId: string }[] {
  return db.select().from(idea_Debates).all()
}

export function chooseGap(db: BetterSQLite3Database, gapId: GapId, jobId: string): void {
  db.insert(idea_Choice)
    .values({ id: 'chosen', gapId, jobId, chosenAt: Date.now() })
    .onConflictDoUpdate({ target: idea_Choice.id, set: { gapId, jobId, chosenAt: Date.now() } })
    .run()
}

export function chosenGapId(db: BetterSQLite3Database): GapId | null {
  return db.select().from(idea_Choice).where(eq(idea_Choice.id, 'chosen')).get()?.gapId ?? null
}
