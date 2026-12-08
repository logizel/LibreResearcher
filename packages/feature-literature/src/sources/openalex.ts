import type { Paper, SourceId } from '@libre/contracts'
import { reconstructAbstract } from './abstract'
import type {
  CitationResult,
  SearchRequest,
  SourceClient,
  SourceContext,
  SourcePaper,
} from './types'

interface OpenAlexWork {
  id?: string | null
  doi?: string | null
  title?: string | null
  display_name?: string | null
  publication_year?: number | null
  authorships?: { author?: { display_name?: string | null } | null }[] | null
  primary_location?: {
    source?: { display_name?: string | null } | null
    pdf_url?: string | null
  } | null
  best_oa_location?: { pdf_url?: string | null } | null
  open_access?: { oa_url?: string | null } | null
  abstract_inverted_index?: Record<string, number[]> | null
  ids?: { pmid?: string | null } | null
  referenced_works?: string[] | null
}

interface OpenAlexList {
  results?: OpenAlexWork[] | null
}

const DOI_PREFIX = /^https?:\/\/(dx\.)?doi\.org\//i
const PMID_PREFIX = /^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i

function tail(id: string | null | undefined): string | undefined {
  const part = id?.split('/').filter(Boolean).pop()
  return part || undefined
}

function stripDoi(doi: string | null | undefined): string | undefined {
  const value = doi?.replace(DOI_PREFIX, '').trim().toLowerCase()
  return value || undefined
}

function toPaper(work: OpenAlexWork): SourcePaper | null {
  const title = (work.title ?? work.display_name ?? '').trim()
  if (!title) return null
  const openalex = tail(work.id)
  return {
    doi: stripDoi(work.doi),
    pmid: work.ids?.pmid?.replace(PMID_PREFIX, '').replace(/\/$/, '') || undefined,
    title,
    year: work.publication_year ?? 0,
    authors: (work.authorships ?? [])
      .map((a) => a.author?.display_name?.trim())
      .filter((name): name is string => Boolean(name) && !/\d/.test(name as string)),
    venue: work.primary_location?.source?.display_name ?? undefined,
    abstract: reconstructAbstract(work.abstract_inverted_index),
    oaPdfUrl:
      work.best_oa_location?.pdf_url ??
      work.primary_location?.pdf_url ??
      work.open_access?.oa_url ??
      undefined,
    sources: ['openalex'],
    sourceIds: openalex ? { openalex } : undefined,
  }
}

function papers(list: OpenAlexList | null | undefined): SourcePaper[] {
  return (list?.results ?? []).map(toPaper).filter((p): p is SourcePaper => p !== null)
}

async function resolveWork(
  paper: Paper,
  ctx: SourceContext,
): Promise<{ id: string; work: OpenAlexWork } | null> {
  const stored = (paper as Paper & { sourceIds?: Partial<Record<SourceId, string>> }).sourceIds
  const known = stored?.openalex
  if (known) {
    const work = await ctx.http.get<OpenAlexWork>(
      'openalex',
      `https://api.openalex.org/works/${known}`,
    )
    return { id: known, work }
  }
  if (!paper.doi) return null
  const list = await ctx.http.get<OpenAlexList>(
    'openalex',
    `https://api.openalex.org/works/https://doi.org/${paper.doi}`,
  )
  const work = list.results?.[0]
  const id = tail(work?.id)
  return work && id ? { id, work } : null
}

export const openAlexClient: SourceClient = {
  id: 'openalex',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const params = new URLSearchParams()
    params.set('search', req.text)
    params.set('per-page', String(Math.max(1, req.limit)))
    let url = `https://api.openalex.org/works?${params.toString()}`
    const filters: string[] = []
    if (req.yearFrom !== undefined) filters.push(`from_publication_date:${req.yearFrom}-01-01`)
    if (req.yearTo !== undefined) filters.push(`to_publication_date:${req.yearTo}-12-31`)
    if (filters.length > 0) url += `&filter=${filters.join(',')}`
    if (ctx.settings.unpaywallEmail) {
      url += `&mailto=${encodeURIComponent(ctx.settings.unpaywallEmail)}`
    }

    const data = await ctx.http.get<OpenAlexList>('openalex', url, {
      signal: req.signal ?? ctx.signal,
    })
    return papers(data)
  },

  async citations(paper: Paper, ctx: SourceContext): Promise<CitationResult> {
    const resolved = await resolveWork(paper, ctx)
    if (!resolved) return { references: [], citing: [] }

    const ids = (resolved.work.referenced_works ?? [])
      .map((id) => tail(id))
      .filter((id): id is string => Boolean(id))
      .slice(0, 50)
    const references =
      ids.length === 0
        ? []
        : papers(
            await ctx.http.get<OpenAlexList>(
              'openalex',
              `https://api.openalex.org/works?filter=openalex_id:${ids.join('|')}&per-page=50`,
            ),
          )

    const citing = papers(
      await ctx.http.get<OpenAlexList>(
        'openalex',
        `https://api.openalex.org/works?filter=cites:${resolved.id}&per-page=50`,
      ),
    )
    return { references, citing }
  },
}
