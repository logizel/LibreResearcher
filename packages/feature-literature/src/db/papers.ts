import {
  type Citation,
  newId,
  type Paper,
  type PaperId,
  paperDedupKey,
  type SourceId,
} from '@libre/contracts'
import { and, asc, desc, eq, inArray, isNotNull, isNull, notExists, or } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { SourcePaper } from '../sources/types'
import { lit_Citations, lit_Evidence, lit_Papers } from './schema'

/** A paper plus the ids each source uses for it and the state of its PDF. Never leaves the worker. */
export type StoredPaper = Paper & {
  sourceIds: Partial<Record<SourceId, string>>
  pdfPath?: string | null
  pdfStatus?: 'pending' | 'ok' | 'failed' | null
}

export interface SavePapersContext {
  db: BetterSQLite3Database
  signal?: AbortSignal
}

function filled(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== ''
}

/** Merge papers that describe the same work. The first non-empty value wins. */
export function mergeSourcePapers(papers: SourcePaper[]): SourcePaper[] {
  const groups = new Map<string, SourcePaper>()
  for (const incoming of papers) {
    const key = paperDedupKey(incoming)
    const current = groups.get(key)
    if (!current) {
      groups.set(key, {
        ...incoming,
        sources: [...incoming.sources],
        sourceIds: incoming.sourceIds ? { ...incoming.sourceIds } : undefined,
      })
      continue
    }
    groups.set(key, {
      doi: filled(current.doi) ? current.doi : incoming.doi,
      arxivId: filled(current.arxivId) ? current.arxivId : incoming.arxivId,
      pmid: filled(current.pmid) ? current.pmid : incoming.pmid,
      title: filled(current.title) ? current.title : incoming.title,
      year: current.year || incoming.year,
      authors: current.authors.length > 0 ? current.authors : incoming.authors,
      venue: filled(current.venue) ? current.venue : incoming.venue,
      abstract: filled(current.abstract) ? current.abstract : incoming.abstract,
      oaPdfUrl: filled(current.oaPdfUrl) ? current.oaPdfUrl : incoming.oaPdfUrl,
      sources: [...new Set([...current.sources, ...incoming.sources])],
      sourceIds: { ...current.sourceIds, ...incoming.sourceIds },
    })
  }
  return [...groups.values()]
}

export type PaperRow = typeof lit_Papers.$inferSelect

export function paperFromRow(row: PaperRow): Paper {
  return {
    id: row.id,
    doi: row.doi ?? undefined,
    arxivId: row.arxivId ?? undefined,
    pmid: row.pmid ?? undefined,
    title: row.title,
    year: row.year,
    authors: row.authors,
    venue: row.venue ?? undefined,
    abstract: row.abstract ?? undefined,
    oaPdfUrl: row.oaPdfUrl ?? undefined,
    sources: row.sources,
  }
}

function fromRow(row: PaperRow): SourcePaper {
  return { ...paperFromRow(row), sourceIds: row.sourceIds }
}

function fromSource(id: PaperId, paper: SourcePaper): Paper {
  return {
    id,
    doi: paper.doi,
    arxivId: paper.arxivId,
    pmid: paper.pmid,
    title: paper.title,
    year: paper.year,
    authors: paper.authors,
    venue: paper.venue,
    abstract: paper.abstract,
    oaPdfUrl: paper.oaPdfUrl,
    sources: paper.sources,
  }
}

/**
 * Save papers, merging by `paperDedupKey`. A paper already in the table keeps its id and gains the
 * new source and any field it was missing. Safe to call again with the same papers.
 */
export function savePapers(
  ctx: SavePapersContext,
  papers: SourcePaper[],
  opts: { relevance?: (paper: SourcePaper) => number } = {},
): Paper[] {
  const now = Date.now()
  const saved: Paper[] = []

  for (const paper of mergeSourcePapers(papers)) {
    ctx.signal?.throwIfAborted()
    const key = paperDedupKey(paper)
    const incomingRelevance = opts.relevance?.(paper)
    const existing = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.dedupKey, key)).get()

    if (existing) {
      const merged = mergeSourcePapers([fromRow(existing), paper])[0]
      const relevance =
        incomingRelevance === undefined
          ? existing.relevance
          : Math.max(existing.relevance ?? incomingRelevance, incomingRelevance)
      ctx.db
        .update(lit_Papers)
        .set({
          doi: merged.doi ?? null,
          arxivId: merged.arxivId ?? null,
          pmid: merged.pmid ?? null,
          title: merged.title,
          year: merged.year,
          authors: merged.authors,
          venue: merged.venue ?? null,
          abstract: merged.abstract ?? null,
          oaPdfUrl: merged.oaPdfUrl ?? null,
          sources: merged.sources,
          sourceIds: merged.sourceIds ?? {},
          relevance,
          updatedAt: now,
        })
        .where(eq(lit_Papers.id, existing.id))
        .run()
      saved.push(fromSource(existing.id, merged))
      continue
    }

    const id = newId('pap') as PaperId
    ctx.db
      .insert(lit_Papers)
      .values({
        id,
        dedupKey: key,
        doi: paper.doi ?? null,
        arxivId: paper.arxivId ?? null,
        pmid: paper.pmid ?? null,
        title: paper.title,
        year: paper.year,
        authors: paper.authors,
        venue: paper.venue ?? null,
        abstract: paper.abstract ?? null,
        oaPdfUrl: paper.oaPdfUrl ?? null,
        sources: paper.sources,
        sourceIds: paper.sourceIds ?? {},
        relevance: incomingRelevance ?? null,
        included: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run()

    const row = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.dedupKey, key)).get()
    if (row) saved.push(paperFromRow(row))
  }

  return saved
}

export function getStoredPaper(db: BetterSQLite3Database, id: PaperId): StoredPaper | null {
  const row = db.select().from(lit_Papers).where(eq(lit_Papers.id, id)).get()
  return row ? { ...paperFromRow(row), sourceIds: row.sourceIds, ...pdfOf(row) } : null
}

function pdfOf(row: PaperRow): Pick<StoredPaper, 'pdfPath' | 'pdfStatus'> {
  return { pdfPath: row.pdfPath, pdfStatus: row.pdfStatus }
}

/** Papers whose PDF has not been processed yet, most relevant first. */
export function listPapersToProcess(db: BetterSQLite3Database, limit: number): StoredPaper[] {
  return (
    db
      .select()
      .from(lit_Papers)
      // A paper with no free PDF stays failed, so the next run moves on to new papers instead of
      // trying the same ones again. Adding its PDF by hand processes it by id.
      .where(or(isNull(lit_Papers.pdfStatus), eq(lit_Papers.pdfStatus, 'pending')))
      .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
      .limit(limit)
      .all()
      .map((row) => ({ ...paperFromRow(row), sourceIds: row.sourceIds, ...pdfOf(row) }))
  )
}

/**
 * Included papers that have no confirmed evidence cell yet, most relevant first. With `ids`, only
 * those papers, and still only when they are included and have no confirmed cell.
 */
export function listPapersNeedingEvidence(
  db: BetterSQLite3Database,
  ids?: readonly PaperId[],
): StoredPaper[] {
  if (ids && ids.length === 0) return []
  const confirmed = db
    .select({ paperId: lit_Evidence.paperId })
    .from(lit_Evidence)
    .where(and(eq(lit_Evidence.paperId, lit_Papers.id), eq(lit_Evidence.confirmed, true)))
  return db
    .select()
    .from(lit_Papers)
    .where(
      and(
        eq(lit_Papers.included, true),
        notExists(confirmed),
        ids ? inArray(lit_Papers.id, [...ids]) : undefined,
      ),
    )
    .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
    .all()
    .map((row) => ({ ...paperFromRow(row), sourceIds: row.sourceIds, ...pdfOf(row) }))
}

/** A paper without the per-source ids, for other areas. */
export function getPaper(db: BetterSQLite3Database, id: PaperId): Paper | null {
  const row = db.select().from(lit_Papers).where(eq(lit_Papers.id, id)).get()
  return row ? paperFromRow(row) : null
}

export function listStoredPapers(
  db: BetterSQLite3Database,
  filter: { included?: boolean } = {},
): Paper[] {
  const base = db.select().from(lit_Papers)
  const rows =
    filter.included === undefined
      ? base.orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt)).all()
      : base
          .where(eq(lit_Papers.included, filter.included))
          .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
          .all()
  return rows.map(paperFromRow)
}

export function setPaperIncluded(db: BetterSQLite3Database, id: PaperId, included: boolean): void {
  db.update(lit_Papers).set({ included, updatedAt: Date.now() }).where(eq(lit_Papers.id, id)).run()
}

/** Papers the researcher has not decided on yet, most relevant first. */
export function listUndecidedPapers(db: BetterSQLite3Database): Paper[] {
  return db
    .select()
    .from(lit_Papers)
    .where(isNull(lit_Papers.included))
    .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
    .all()
    .map(paperFromRow)
}

/** Papers the researcher already decided, with the choice, for the ranker. */
export function listDecidedPapers(
  db: BetterSQLite3Database,
): { paper: Paper; included: boolean }[] {
  return db
    .select()
    .from(lit_Papers)
    .where(isNotNull(lit_Papers.included))
    .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
    .all()
    .map((row) => ({ paper: paperFromRow(row), included: row.included === true }))
}

export function saveCitations(db: BetterSQLite3Database, citations: Citation[]): void {
  if (citations.length === 0) return
  db.insert(lit_Citations).values(citations).onConflictDoNothing().run()
}
