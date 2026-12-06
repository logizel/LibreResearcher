import { type Citation, type Paper, paperDedupKey, type SourceId } from '@libre/contracts'
import { type StoredPaper, saveCitations, savePapers } from '../db/papers'
import { createSourceHttp } from '../sources/http'
import { openAlexClient } from '../sources/openalex'
import { semanticScholarClient } from '../sources/semanticscholar'
import type { SourceClient, SourceContext, SourcePaper } from '../sources/types'
import type { SearchToolContext } from './search'

export interface CitationDeps {
  clients?: SourceClient[]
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
): Promise<CitationChaseResult> {
  const clients = (deps.clients ?? defaultCitationClients).filter(
    (client): client is SourceClient & Required<Pick<SourceClient, 'citations'>> =>
      typeof client.citations === 'function',
  )
  const http = createSourceHttp()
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

  const saved = savePapers({ db: ctx.db, signal: ctx.signal }, [...references, ...citing])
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
