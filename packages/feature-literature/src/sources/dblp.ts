import type { SearchRequest, SourceClient, SourceContext, SourcePaper } from './types'

interface DblpAuthor {
  text?: string | null
}

interface DblpHit {
  info?: {
    title?: string | null
    authors?: { author?: DblpAuthor | DblpAuthor[] | string | null } | null
    year?: string | null
    venue?: string | null
    doi?: string | null
    key?: string | null
  } | null
}

interface DblpList {
  result?: { hits?: { hit?: DblpHit | DblpHit[] | null } | null } | null
}

function authorsOf(info: NonNullable<DblpHit['info']>): string[] {
  const raw = info.authors?.author
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  return list
    .map((a) => (typeof a === 'string' ? a : a.text)?.trim())
    .filter((name): name is string => Boolean(name))
}

function toPaper(info: NonNullable<DblpHit['info']>): SourcePaper | null {
  const title = info.title?.replace(/\.$/, '').trim()
  if (!title) return null
  const doi = info.doi?.trim().toLowerCase() || undefined
  const key = info.key?.trim() || undefined
  return {
    doi,
    title,
    year: info.year ? Number(info.year) : 0,
    authors: authorsOf(info),
    venue: info.venue ?? undefined,
    sources: ['dblp'],
    sourceIds: key ? { dblp: key } : undefined,
  }
}

export const dblpClient: SourceClient = {
  id: 'dblp',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const params = new URLSearchParams({
      q: req.text,
      format: 'json',
      h: String(Math.max(1, req.limit)),
    })
    const data = await ctx.http.get<DblpList>(
      'dblp',
      `https://dblp.org/search/publ/api?${params.toString()}`,
      { signal: req.signal ?? ctx.signal },
    )
    const raw = data.result?.hits?.hit
    const hits = Array.isArray(raw) ? raw : raw ? [raw] : []
    return hits
      .map((hit) => (hit.info ? toPaper(hit.info) : null))
      .filter((paper): paper is SourcePaper => {
        if (!paper) return false
        if (req.yearFrom !== undefined && paper.year > 0 && paper.year < req.yearFrom) return false
        if (req.yearTo !== undefined && paper.year > 0 && paper.year > req.yearTo) return false
        return true
      })
  },
}
