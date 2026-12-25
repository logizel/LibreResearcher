import type { BaseContext, Ports } from '@libre/contracts'
import { asc } from 'drizzle-orm'
import { listStoredPapers, getPaper as readPaper } from './db/papers'
import { getPassage, listVisiblePassages } from './db/passages'
import { latestApprovedBrief } from './db/plans'
import { lit_SearchLog } from './db/schema'
import { listEvidence } from './db/screening'
import { safeReason } from './processing/download'
import { createTransformersEmbedder, type Embedder } from './processing/embed'
import { createTransformersReranker, type Reranker } from './processing/rerank'
import { searchLibrary } from './search/library'
import { searchSources } from './tools/search'

export interface PortDeps {
  /** Tests replace the local models so they never download them. */
  embedder?: Embedder
  reranker?: Reranker
}

/**
 * The real literature ports. Other areas read papers and passages through these; they never see the
 * per-source ids, hidden text or a source key. The local models load on first use.
 */
export function createPorts(base: BaseContext, deps: PortDeps = {}): Partial<Ports> {
  let embedder = deps.embedder
  let reranker = deps.reranker
  const getEmbedder = () => (embedder ??= createTransformersEmbedder({ dataDir: base.dataDir }))
  const getReranker = () => (reranker ??= createTransformersReranker({ dataDir: base.dataDir }))

  return {
    papers: {
      async getPaper(id) {
        return readPaper(base.db, id)
      },
      async listPapers(filter) {
        return listStoredPapers(base.db, filter)
      },
      async getBrief() {
        return latestApprovedBrief(base.db)
      },
      async listSearchLog() {
        return base.db
          .select()
          .from(lit_SearchLog)
          .orderBy(asc(lit_SearchLog.ts))
          .all()
          .map((row) => ({
            source: row.source,
            query: row.query,
            subQuestionId: row.subQuestionId ?? undefined,
            resultCount: row.resultCount,
            ts: row.ts,
            ...(row.error ? { error: row.error } : {}),
          }))
      },
    },
    search: {
      async searchPapers(q) {
        const result = await searchSources(
          { db: base.db, secret: base.secret, settings: base.settings },
          { text: q.text, yearFrom: q.yearFrom, yearTo: q.yearTo, limit: q.limit ?? 20 },
        )
        return result.papers
      },
      async searchReport(q) {
        const result = await searchSources(
          { db: base.db, secret: base.secret, settings: base.settings, signal: q.signal },
          { text: q.text, yearFrom: q.yearFrom, yearTo: q.yearTo, limit: q.limit ?? 20 },
        )
        const failed = new Set(result.errors.map((e) => e.source))
        return {
          papers: result.papers,
          searched: [
            ...new Set(result.searchLog.map((e) => e.source).filter((s) => !failed.has(s))),
          ],
          failed: result.errors.map((e) => ({ source: e.source, message: safeReason(e.message) })),
        }
      },
    },
    passages: {
      async getPassage(id) {
        return getPassage(base.db, id)
      },
      async searchPassages(q) {
        return searchLibrary(
          { db: base.db },
          { text: q.text, limit: q.limit, paperIds: q.paperIds },
          { embedder: getEmbedder(), reranker: getReranker() },
        )
      },
      async listPassages(q) {
        return listVisiblePassages(base.db, q)
      },
    },
    embed: {
      async embed(texts) {
        return getEmbedder().embed(texts)
      },
    },
    evidence: {
      async getConfirmedTable() {
        return listEvidence(base.db, true)
      },
    },
  }
}
