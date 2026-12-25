import type { PaperId, Passage, PassageHit, PassageId } from '@libre/contracts'
import { inArray, type SQL, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { passageFromRow } from '../db/passages'
import { lit_Passages } from '../db/schema'
import type { Embedder } from '../processing/embed'
import type { Reranker } from '../processing/rerank'

export interface LibraryQuery {
  text: string
  /** Clamped to 8..15, default 12. */
  limit?: number
  paperIds?: PaperId[]
}

export interface LibraryDeps {
  embedder: Embedder
  reranker?: Reranker
}

export interface LibraryContext {
  db: BetterSQLite3Database
  signal?: AbortSignal
}

const MIN_RESULTS = 8
const MAX_RESULTS = 15
const DEFAULT_RESULTS = 12
const CANDIDATES = 50
const FTS_BONUS = 0.1

/** A condition that keeps the papers asked for, inside the query: after its limit is too late. */
const among = (column: SQL, paperIds: PaperId[] | undefined): SQL =>
  paperIds
    ? sql`and ${column} in (${sql.join(
        paperIds.map((id) => sql`${id}`),
        sql`, `,
      )})`
    : sql``

function ftsMatches(db: BetterSQLite3Database, text: string, paperIds?: PaperId[]): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (words.length === 0) return new Set()
  const match = words.map((word) => `"${word}"`).join(' OR ')
  const rows = db.all<{ passage_id: string }>(
    sql`select passage_id from lit_passages_fts where lit_passages_fts match ${match} ${among(sql`paper_id`, paperIds)} order by bm25(lit_passages_fts) limit ${CANDIDATES}`,
  )
  return new Set(rows.map((row) => row.passage_id))
}

/** Passage ids with their vector distance, nearest first. */
async function vectorMatches(
  ctx: LibraryContext,
  text: string,
  embedder: Embedder,
  paperIds?: PaperId[],
): Promise<Map<string, number>> {
  const [vector] = await embedder.embed([text], { signal: ctx.signal })
  if (!vector) return new Map()
  const inPapers = paperIds
    ? sql`and rowid in (select vec_rowid from lit_passages where vec_rowid is not null ${among(sql`paper_id`, paperIds)})`
    : sql``
  const rows = ctx.db.all<{ rowid: number; distance: number }>(
    sql`select rowid, distance from lit_passage_vec where embedding match ${Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)} ${inPapers} order by distance limit ${CANDIDATES}`,
  )
  if (rows.length === 0) return new Map()

  const rowids = rows.map((row) => Number(row.rowid))
  const stored = ctx.db
    .select({ id: lit_Passages.id, vecRowid: lit_Passages.vecRowid })
    .from(lit_Passages)
    .where(inArray(lit_Passages.vecRowid, rowids))
    .all()
  const byRowid = new Map(stored.map((row) => [row.vecRowid, row.id]))

  const distances = new Map<string, number>()
  for (const row of rows) {
    const id = byRowid.get(Number(row.rowid))
    if (id) distances.set(id, row.distance)
  }
  return distances
}

/**
 * Search the stored passages by keyword (FTS5) and by meaning (sqlite-vec), keep only visible
 * passages, then let the reranker put them in order. Results always carry a passage id, so an agent
 * can cite exactly what it was shown.
 */
export async function searchLibrary(
  ctx: LibraryContext,
  query: LibraryQuery,
  deps: LibraryDeps,
): Promise<PassageHit[]> {
  const text = query.text.trim()
  if (!text || query.paperIds?.length === 0) return []
  ctx.signal?.throwIfAborted()

  const keyword = ftsMatches(ctx.db, text, query.paperIds)
  const vectors = await vectorMatches(ctx, text, deps.embedder, query.paperIds)
  const ids = [...new Set([...keyword, ...vectors.keys()])]
  if (ids.length === 0) return []

  const passages: Passage[] = ctx.db
    .select()
    .from(lit_Passages)
    .where(inArray(lit_Passages.id, ids as PassageId[]))
    .all()
    .filter((row) => !row.hiddenTextFlag)
    .map(passageFromRow)

  if (passages.length === 0) return []
  ctx.signal?.throwIfAborted()

  let scores: number[]
  if (deps.reranker) {
    scores = await deps.reranker.rank(
      text,
      passages.map((passage) => ({ id: passage.id, text: passage.text })),
    )
  } else {
    scores = passages.map((passage) => {
      const distance = vectors.get(passage.id)
      const base = distance === undefined ? 0 : 1 / (1 + distance)
      return base + (keyword.has(passage.id) ? FTS_BONUS : 0)
    })
  }

  const limit = Math.min(MAX_RESULTS, Math.max(MIN_RESULTS, query.limit ?? DEFAULT_RESULTS))
  return passages
    .map((passage, i) => ({ passage, score: scores[i] ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}
