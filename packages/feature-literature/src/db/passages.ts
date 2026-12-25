import { newId, type PaperId, type Passage, type PassageId } from '@libre/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { Embedder } from '../processing/embed'
import type { ExtractedText } from '../processing/types'
import { lit_Passages } from './schema'

export interface PassageStoreContext {
  db: BetterSQLite3Database
  signal?: AbortSignal
}

type PassageRow = typeof lit_Passages.$inferSelect

export function passageFromRow(row: PassageRow): Passage {
  return {
    id: row.id,
    paperId: row.paperId,
    text: row.text,
    page: row.page,
    bbox: row.bbox,
    section: row.section ?? undefined,
    kind: row.kind,
    hiddenTextFlag: row.hiddenTextFlag,
  }
}

/** All passages of a paper, hidden ones included, in the order they appear. */
export function listPassages(db: BetterSQLite3Database, paperId: PaperId): Passage[] {
  return db
    .select()
    .from(lit_Passages)
    .where(eq(lit_Passages.paperId, paperId))
    .orderBy(sql`rowid`)
    .all()
    .map(passageFromRow)
}

/**
 * Visible passages in reading order, of the given papers or of every paper, for the passages port.
 * Hidden text is left out.
 */
export function listVisiblePassages(
  db: BetterSQLite3Database,
  q: { paperIds?: PaperId[]; limit?: number },
): Passage[] {
  const limit = Math.max(1, Math.min(q.limit ?? 500, 5000))
  const visible = eq(lit_Passages.hiddenTextFlag, false)
  const where =
    q.paperIds === undefined ? visible : and(visible, inArray(lit_Passages.paperId, q.paperIds))
  if (q.paperIds !== undefined && q.paperIds.length === 0) return []
  return db
    .select()
    .from(lit_Passages)
    .where(where)
    .orderBy(lit_Passages.paperId, sql`rowid`)
    .limit(limit)
    .all()
    .map(passageFromRow)
}

/** One passage, or null when it is hidden: hidden text never reaches an agent. */
export function getPassage(db: BetterSQLite3Database, id: PassageId): Passage | null {
  const row = db.select().from(lit_Passages).where(eq(lit_Passages.id, id)).get()
  if (!row || row.hiddenTextFlag) return null
  return passageFromRow(row)
}

/**
 * Replace every passage of a paper. The FTS and vector triggers follow the delete, visible text is
 * embedded in one call, and each vector's row id is stored on its passage. Safe to call again.
 */
export async function replacePassages(
  ctx: PassageStoreContext,
  paperId: PaperId,
  passages: ExtractedText[],
  embedder: Embedder,
): Promise<Passage[]> {
  ctx.signal?.throwIfAborted()
  ctx.db.delete(lit_Passages).where(eq(lit_Passages.paperId, paperId)).run()

  const now = Date.now()
  const visible: { id: PassageId; text: string }[] = []
  for (const passage of passages) {
    const id = newId('pas') as PassageId
    ctx.db
      .insert(lit_Passages)
      .values({
        id,
        paperId,
        text: passage.text,
        page: passage.page,
        bbox: passage.bbox,
        section: passage.section ?? null,
        kind: passage.kind,
        hiddenTextFlag: passage.hidden,
        createdAt: now,
      })
      .run()
    if (!passage.hidden) visible.push({ id, text: passage.text })
  }

  if (visible.length > 0) {
    const vectors = await embedder.embed(
      visible.map((passage) => passage.text),
      { signal: ctx.signal },
    )
    for (let i = 0; i < visible.length; i++) {
      const vector = vectors[i]
      const result = ctx.db.run(
        sql`insert into lit_passage_vec(embedding) values (${Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)})`,
      )
      ctx.db
        .update(lit_Passages)
        .set({ vecRowid: Number(result.lastInsertRowid) })
        .where(eq(lit_Passages.id, visible[i].id))
        .run()
    }
  }

  return listPassages(ctx.db, paperId)
}

/** The stored vectors of a paper's passages, by passage id. Passages without one are left out. */
export function passageVectors(
  db: BetterSQLite3Database,
  paperId: PaperId,
): Map<string, Float32Array> {
  const rows = db.all<{ id: string; embedding: Uint8Array }>(
    sql`select p.id as id, v.embedding as embedding from lit_passages p join lit_passage_vec v on v.rowid = p.vec_rowid where p.paper_id = ${paperId}`,
  )
  return new Map(
    rows.map((row) => [row.id, new Float32Array(Uint8Array.from(row.embedding).buffer)]),
  )
}

/** The section name of a passage made from a paper's abstract. Such a passage has page 0. */
export const ABSTRACT_SECTION = 'Abstract'

/**
 * A paper with no PDF text still has its abstract from the search source. This stores the abstract
 * as the paper's one passage, so evidence and answers can cite it. It does nothing when the paper
 * already has passages or has no abstract. Returns the paper's passages.
 */
export async function ensureAbstractPassage(
  ctx: PassageStoreContext,
  paper: { id: PaperId; abstract?: string | null },
  embedder: Embedder,
): Promise<Passage[]> {
  const existing = listPassages(ctx.db, paper.id)
  const abstract = paper.abstract?.trim()
  if (existing.length > 0 || !abstract) return existing
  return replacePassages(
    ctx,
    paper.id,
    [
      {
        text: abstract,
        page: 0,
        bbox: [0, 0, 0, 0],
        hidden: false,
        section: ABSTRACT_SECTION,
        kind: 'text',
      },
    ],
    embedder,
  )
}
