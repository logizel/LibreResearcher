import { type Citation, type Paper, paperDedupKey, type SourceId } from '@libre/contracts'
import { type StoredPaper, saveCitations, savePapers } from '../db/papers'
import { sourceHttp } from '../sources/http'
import { openAlexClient } from '../sources/openalex'
import { semanticScholarClient } from '../sources/semanticscholar'
import type { SourceClient, SourceContext, SourcePaper } from '../sources/types'
import { inYears, relevanceScore, type SearchToolContext } from './search'

export interface CitationDeps {
  clients?: SourceClient[]
}

/** Which linked papers are worth keeping. Without it, every reference and citing paper is kept. */
export interface CitationFilter {
  yearFrom?: number
  yearTo?: number
  /** Words of the review question: a linked paper must share some of them. */
  topic?: string
  /** Scores a linked paper instead of `topic`; one with 0 is left out. */
  score?(paper: SourcePaper): number
  /** At most this many per direction, best matches first. */
  max?: number
}

export interface CitationChaseResult {
  papers: Paper[]
  citations: Citation[]
  errors: { source: SourceId; message: string }[]
}

/** The two sources that know which papers cite which. */
const defaultCitationClients = [openAlexClient, semanticScholarClient]

/**
 * Fetch the references and the citing papers of one paper, save the papers, then save both
 * directions of the links. Sources are independent: one failing does not lose the other's links.
 */
export async function chaseCitations(
  ctx: SearchToolContext,
  paper: StoredPaper,
  deps: CitationDeps = {},
  filter: CitationFilter = {},
): Promise<CitationChaseResult> {
  const clients = (deps.clients ?? defaultCitationClients).filter(
    (client): client is SourceClient & Required<Pick<SourceClient, 'citations'>> =>
      typeof client.citations === 'function',
  )
  const http = sourceHttp()
  const sourceCtx: SourceContext = {
    http,
    secret: ctx.secret,
    settings: ctx.settings,
    signal: ctx.signal,
    progress: ctx.progress,
  }

  const settled = await Promise.allSettled(
    clients.map(async (client) => {
      ctx.progress?.(`Looking up citations in ${client.id}`)
      try {
        return await client.citations(paper, sourceCtx)
      } finally {
        ctx.step?.()
      }
    }),
  )

  const errors: CitationChaseResult['errors'] = []
  const references: SourcePaper[] = []
  const citing: SourcePaper[] = []

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      references.push(...result.value.references)
      citing.push(...result.value.citing)
    } else {
      const reason = result.reason
      errors.push({
        source: clients[index].id,
        message: reason instanceof Error ? reason.message : String(reason),
      })
    }
  })

  // A well-known paper has thousands of links: keep the few that fit the review, scored like
  // search results, so they rank and screen like the rest.
  const scored = filter.score !== undefined || filter.topic !== undefined
  const score = (p: SourcePaper) =>
    filter.score ? filter.score(p) : filter.topic ? relevanceScore(p, filter.topic) : 0
  const keep = (list: SourcePaper[]) => {
    const fitting = list.filter((p) => inYears(p, filter) && (!scored || score(p) > 0))
    fitting.sort((a, b) => score(b) - score(a))
    return filter.max === undefined ? fitting : fitting.slice(0, filter.max)
  }
  const kept = [...keep(references), ...keep(citing)]
  const saved = savePapers(
    { db: ctx.db, signal: ctx.signal },
    kept,
    scored ? { relevance: score } : undefined,
  )
  const byKey = new Map(saved.map((savedPaper) => [paperDedupKey(savedPaper), savedPaper]))
  const citations: Citation[] = []
  const seen = new Set<string>()

  const add = (citation: Citation) => {
    const key = `${citation.citingPaperId}|${citation.citedPaperId}`
    if (seen.has(key)) return
    seen.add(key)
    citations.push(citation)
  }

  for (const reference of references) {
    const savedReference = byKey.get(paperDedupKey(reference))
    if (savedReference) add({ citingPaperId: paper.id, citedPaperId: savedReference.id })
  }
  for (const citingPaper of citing) {
    const savedCiting = byKey.get(paperDedupKey(citingPaper))
    if (savedCiting) add({ citingPaperId: savedCiting.id, citedPaperId: paper.id })
  }

  saveCitations(ctx.db, citations)
  return { papers: saved, citations, errors }
}
