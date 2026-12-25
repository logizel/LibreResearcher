import { createHash } from 'node:crypto'
import type {
  AppSettings,
  Paper,
  ProgressData,
  SearchLogEntry,
  SecretId,
  SourceId,
} from '@libre/contracts'
import { sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { savePapers } from '../db/papers'
import { lit_SearchLog } from '../db/schema'
import { safeReason } from '../processing/download'
import { arxivClient } from '../sources/arxiv'
import { coreClient } from '../sources/core'
import { crossrefClient } from '../sources/crossref'
import { dblpClient } from '../sources/dblp'
import { createSourceHttp, sourceHttp } from '../sources/http'
import { openAlexClient } from '../sources/openalex'
import { pubmedClient } from '../sources/pubmed'
import { semanticScholarClient } from '../sources/semanticscholar'
import type { SourceClient, SourceContext, SourcePaper } from '../sources/types'

export interface SearchToolContext {
  db: BetterSQLite3Database
  secret(id: SecretId): string | null
  settings: AppSettings
  signal?: AbortSignal
  progress?(message: string, data?: ProgressData): void
  step?(): void
  jobId?: string
}

export interface SearchToolRequest {
  text: string
  yearFrom?: number
  yearTo?: number
  limit?: number
  subQuestionId?: string
  jobId?: string
  signal?: AbortSignal
}

export interface SearchDeps {
  clients?: SourceClient[]
  http?: ReturnType<typeof createSourceHttp>
  fetch?: typeof globalThis.fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export interface SearchToolResult {
  papers: Paper[]
  searchLog: SearchLogEntry[]
  errors: { source: SourceId; message: string }[]
}

/** Every source that can search. Unpaywall only looks up a known DOI, so it is not here. */
export const defaultSearchClients: SourceClient[] = [
  openAlexClient,
  semanticScholarClient,
  arxivClient,
  crossrefClient,
  pubmedClient,
  dblpClient,
  coreClient,
]

/**
 * A rough relevance score from 0 upward: query words in the title count more than in the abstract.
 * A paper found by several sources also gets a boost in the search tool.
 */
export function relevanceScore(paper: Pick<Paper, 'title' | 'abstract'>, query: string): number {
  const terms = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean),
    ),
  ]
  if (terms.length === 0) return 0
  const title = paper.title.toLowerCase()
  const abstract = (paper.abstract ?? '').toLowerCase()
  let score = 0
  for (const term of terms) {
    if (title.includes(term)) score += 2
    if (abstract.includes(term)) score += 1
  }
  return score / (3 * terms.length)
}

/**
 * Inside the review's years. Some sources ignore the range, or know no year (0): with a range set,
 * those papers are left out. Exported for the citation tool.
 */
export function inYears(paper: { year: number }, range: { yearFrom?: number; yearTo?: number }) {
  if (range.yearFrom !== undefined && paper.year < range.yearFrom) return false
  if (range.yearTo !== undefined && (paper.year <= 0 || paper.year > range.yearTo)) return false
  return true
}

function logId(jobId: string | undefined, entry: SearchLogEntry): string {
  const hash = createHash('sha1')
    .update(`${jobId ?? ''}|${entry.source}|${entry.query}|${entry.subQuestionId ?? ''}`)
    .digest('hex')
  return `sl_${hash}`
}

/**
 * Search every client at once, merge the answers, save them, and log what each source said. A
 * failing source is reported, not thrown: the healthy sources still produce papers.
 */
export async function searchSources(
  ctx: SearchToolContext,
  req: SearchToolRequest,
  deps: SearchDeps = {},
): Promise<SearchToolResult> {
  // A source without its key was not searched, so it must not be logged as searched with 0 results.
  const clients = (deps.clients ?? defaultSearchClients).filter((client) => {
    if (!client.needsKey || ctx.secret(client.needsKey)) return true
    ctx.progress?.(
      `${client.id} was not searched: it needs a key. Add one in Settings, under Scholarly sources.`,
      { source: client.id },
    )
    return false
  })
  const http =
    deps.http ??
    (deps.fetch || deps.sleep || deps.now
      ? createSourceHttp({ fetch: deps.fetch, sleep: deps.sleep, now: deps.now })
      : sourceHttp())
  const jobId = req.jobId ?? ctx.jobId
  const sourceCtx: SourceContext = {
    http,
    secret: ctx.secret,
    settings: ctx.settings,
    signal: req.signal ?? ctx.signal,
    progress: ctx.progress,
  }

  const settled = await Promise.allSettled(
    clients.map(async (client) => {
      ctx.progress?.(`Searching ${client.id} for "${req.text}"`, { source: client.id })
      try {
        return await client.search(
          {
            text: req.text,
            yearFrom: req.yearFrom,
            yearTo: req.yearTo,
            limit: req.limit ?? 20,
            signal: req.signal ?? ctx.signal,
          },
          sourceCtx,
        )
      } finally {
        ctx.step?.()
      }
    }),
  )

  const errors: SearchToolResult['errors'] = []
  const searchLog: SearchLogEntry[] = []
  const found: SourcePaper[] = []
  const ts = Date.now()

  settled.forEach((result, index) => {
    const client = clients[index]
    if (result.status === 'fulfilled') {
      found.push(...result.value.filter((paper) => inYears(paper, req)))
      searchLog.push({
        source: client.id,
        query: req.text,
        subQuestionId: req.subQuestionId,
        resultCount: result.value.length,
        ts,
      })
    } else {
      const reason = result.reason
      const message = reason instanceof Error ? reason.message : String(reason)
      errors.push({ source: client.id, message })
      // Said where the researcher follows the job, so a failing source never looks like "0 found".
      ctx.progress?.(`${client.id} failed: ${message}`, { source: client.id })
      searchLog.push({
        source: client.id,
        query: req.text,
        subQuestionId: req.subQuestionId,
        resultCount: 0,
        ts,
        error: safeReason(message),
      })
    }
  })

  if (searchLog.length > 0) {
    ctx.db
      .insert(lit_SearchLog)
      .values(
        searchLog.map((entry) => ({
          id: logId(jobId, entry),
          source: entry.source,
          query: entry.query,
          subQuestionId: entry.subQuestionId ?? null,
          resultCount: entry.resultCount,
          ts: entry.ts,
          jobId: jobId ?? null,
          error: entry.error ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: lit_SearchLog.id,
        // The same search again, because the source was busy: what it said last is what counts.
        set: {
          resultCount: sql`excluded.result_count`,
          ts: sql`excluded.ts`,
          error: sql`excluded.error`,
        },
      })
      .run()
  }

  const saved = savePapers({ db: ctx.db, signal: ctx.signal }, found, {
    relevance: (paper) => relevanceScore(paper, req.text) + 0.5 * (paper.sources.length - 1),
  })

  const ranked = saved
    .map((paper) => ({
      paper,
      score: relevanceScore(paper, req.text) + 0.5 * (paper.sources.length - 1),
    }))
    .sort((a, b) => b.score - a.score || a.paper.title.localeCompare(b.paper.title))
    .slice(0, req.limit ?? 20)
    .map((entry) => entry.paper)

  return { papers: ranked, searchLog, errors }
}
