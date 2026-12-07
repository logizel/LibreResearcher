import type { Paper, SourceId } from '@libre/contracts'
import type {
  CitationResult,
  SearchRequest,
  SourceClient,
  SourceContext,
  SourcePaper,
} from './types'

interface S2Paper {
  paperId?: string | null
  title?: string | null
  year?: number | null
  authors?: { name?: string | null }[] | null
  venue?: string | null
  abstract?: string | null
  externalIds?: Record<string, string | null> | null
  openAccessPdf?: { url?: string | null } | null
}

interface S2Search {
  data?: S2Paper[] | null
}

interface S2References {
  data?: { citedPaper?: S2Paper | null }[] | null
}

interface S2Citations {
  data?: { citingPaper?: S2Paper | null }[] | null
}

const FIELDS = 'title,year,authors,venue,abstract,externalIds,openAccessPdf'
const DOI_PREFIX = /^https?:\/\/(dx\.)?doi\.org\//i

function toPaper(raw: S2Paper): SourcePaper | null {
  const title = (raw.title ?? '').trim()
  if (!title) return null
  const doi = raw.externalIds?.DOI?.replace(DOI_PREFIX, '').trim().toLowerCase()
  const arxivId = raw.externalIds?.ArXiv?.trim() || undefined
  const pmid = raw.externalIds?.PubMed?.trim() || undefined
  const semanticscholar = raw.paperId?.trim() || undefined
  return {
    doi: doi || undefined,
    arxivId,
    pmid,
    title,
    year: raw.year ?? 0,
    authors: (raw.authors ?? [])
      .map((a) => a.name?.trim())
      .filter((name): name is string => Boolean(name)),
    venue: raw.venue ?? undefined,
    abstract: raw.abstract ?? undefined,
    oaPdfUrl: raw.openAccessPdf?.url ?? undefined,
    sources: ['semanticscholar'],
    sourceIds: semanticscholar ? { semanticscholar } : undefined,
  }
}

function toPapers(list: (S2Paper | null | undefined)[] | null | undefined): SourcePaper[] {
  return (list ?? []).map((p) => (p ? toPaper(p) : null)).filter((p): p is SourcePaper => !!p)
}

function paperId(paper: Paper): string | null {
  const stored = (paper as Paper & { sourceIds?: Partial<Record<SourceId, string>> }).sourceIds
  if (stored?.semanticscholar) return stored.semanticscholar
  if (paper.doi) return `DOI:${paper.doi}`
  if (paper.arxivId) return `ARXIV:${paper.arxivId}`
  if (paper.pmid) return `PMID:${paper.pmid}`
  return null
}

function headers(ctx: SourceContext): Record<string, string> | undefined {
  const key = ctx.secret('semanticScholar')
  return key ? { 'x-api-key': key } : undefined
}

export const semanticScholarClient: SourceClient = {
  id: 'semanticscholar',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const url = new URL('https://api.semanticscholar.org/graph/v1/paper/search')
    url.searchParams.set('query', req.text)
    url.searchParams.set('limit', String(Math.max(1, req.limit)))
    url.searchParams.set('fields', FIELDS)
    if (req.yearFrom !== undefined || req.yearTo !== undefined) {
      const from = req.yearFrom !== undefined ? String(req.yearFrom) : ''
      const to = req.yearTo !== undefined ? String(req.yearTo) : ''
      url.searchParams.set('year', `${from}-${to}`)
    }

    const data = await ctx.http.get<S2Search>('semanticscholar', url.toString(), {
      headers: headers(ctx),
      signal: req.signal ?? ctx.signal,
    })
    return toPapers(data.data)
  },

  async citations(paper: Paper, ctx: SourceContext): Promise<CitationResult> {
    const id = paperId(paper)
    if (!id) return { references: [], citing: [] }

    const base = `https://api.semanticscholar.org/graph/v1/paper/${id}`
    // A paper Semantic Scholar does not know answers 404: it simply has no citations there.
    const unknown = <T>(e: unknown): T => {
      if (e instanceof Error && /HTTP 404\b/.test(e.message)) return {} as T
      throw e
    }
    const [refs, cites] = await Promise.all([
      ctx.http
        .get<S2References>('semanticscholar', `${base}/references?fields=${FIELDS}&limit=100`, {
          headers: headers(ctx),
        })
        .catch(unknown<S2References>),
      ctx.http
        .get<S2Citations>('semanticscholar', `${base}/citations?fields=${FIELDS}&limit=100`, {
          headers: headers(ctx),
        })
        .catch(unknown<S2Citations>),
    ])
    return {
      references: toPapers((refs.data ?? []).map((r) => r.citedPaper)),
      citing: toPapers((cites.data ?? []).map((c) => c.citingPaper)),
    }
  },
}
