import type { SearchRequest, SourceClient, SourceContext, SourcePaper } from './types'

interface CoreWork {
  id?: number | string | null
  title?: string | null
  yearPublished?: number | null
  authors?: { name?: string | null }[] | null
  abstract?: string | null
  doi?: string | null
  downloadUrl?: string | null
  publisher?: string | null
}

interface CoreList {
  results?: CoreWork[] | null
}

function toPaper(work: CoreWork): SourcePaper | null {
  const title = work.title?.trim()
  if (!title) return null
  const id = work.id === undefined || work.id === null ? undefined : String(work.id)
  return {
    doi: work.doi?.trim().toLowerCase() || undefined,
    title,
    year: work.yearPublished ?? 0,
    authors: (work.authors ?? [])
      .map((a) => a.name?.trim())
      .filter((name): name is string => Boolean(name)),
    venue: work.publisher ?? undefined,
    abstract: work.abstract ?? undefined,
    oaPdfUrl: work.downloadUrl ?? undefined,
    sources: ['core'],
    sourceIds: id ? { core: id } : undefined,
  }
}

export const coreClient: SourceClient = {
  id: 'core',
  needsKey: 'core',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const key = ctx.secret('core')
    if (!key) return []

    const params = new URLSearchParams({
      q: req.text,
      limit: String(Math.max(1, req.limit)),
    })
    if (req.yearFrom !== undefined) params.set('yearFrom', String(req.yearFrom))
    if (req.yearTo !== undefined) params.set('yearTo', String(req.yearTo))

    const data = await ctx.http.get<CoreList>(
      'core',
      `https://api.core.ac.uk/v3/search/works?${params.toString()}`,
      { headers: { Authorization: `Bearer ${key}` }, signal: req.signal ?? ctx.signal },
    )
    return (data.results ?? []).map(toPaper).filter((paper): paper is SourcePaper => paper !== null)
  },
}
