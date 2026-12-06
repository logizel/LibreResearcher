import type { SearchRequest, SourceClient, SourceContext, SourcePaper } from './types'

interface ESearch {
  esearchresult?: { idlist?: string[] | null } | null
}

interface ESummaryItem {
  title?: string | null
  pubdate?: string | null
  authors?: { name?: string | null }[] | null
  source?: string | null
  fulljournalname?: string | null
  articleids?: { idtype?: string | null; value?: string | null }[] | null
}

interface ESummary {
  result?: (Record<string, unknown> & { uids?: string[] | null }) | null
}

const BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'

function yearOf(pubdate: string | null | undefined): number {
  const match = pubdate?.match(/^(\d{4})/)
  return match ? Number(match[1]) : 0
}

function toPaper(pmid: string, item: ESummaryItem): SourcePaper | null {
  const title = item.title
    ?.replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title) return null
  const doi = item.articleids
    ?.find((id) => id.idtype === 'doi')
    ?.value?.trim()
    .toLowerCase()
  return {
    doi: doi || undefined,
    pmid,
    title,
    year: yearOf(item.pubdate),
    authors: (item.authors ?? [])
      .map((a) => a.name?.trim())
      .filter((name): name is string => Boolean(name)),
    venue: item.source ?? item.fulljournalname ?? undefined,
    sources: ['pubmed'],
    sourceIds: { pubmed: pmid },
  }
}

export const pubmedClient: SourceClient = {
  id: 'pubmed',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const search = new URLSearchParams({
      db: 'pubmed',
      term: req.text,
      retmode: 'json',
      retmax: String(Math.max(1, req.limit)),
      sort: 'relevance',
    })
    if (req.yearFrom !== undefined) search.set('mindate', String(req.yearFrom))
    if (req.yearTo !== undefined) search.set('maxdate', String(req.yearTo))
    if (req.yearFrom !== undefined || req.yearTo !== undefined) search.set('datetype', 'pdat')

    const found = await ctx.http.get<ESearch>(
      'pubmed',
      `${BASE}/esearch.fcgi?${search.toString()}`,
      {
        signal: req.signal ?? ctx.signal,
      },
    )
    const ids = (found.esearchresult?.idlist ?? []).filter(Boolean)
    if (ids.length === 0) return []

    const summaryParams = new URLSearchParams({
      db: 'pubmed',
      id: ids.join(','),
      retmode: 'json',
    })
    const summary = await ctx.http.get<ESummary>(
      'pubmed',
      `${BASE}/esummary.fcgi?${summaryParams.toString()}`,
      { signal: req.signal ?? ctx.signal },
    )
    const result = summary.result
    if (!result) return []
    const uids = result.uids ?? ids
    return uids
      .map((uid) => {
        const item = result[uid] as ESummaryItem | undefined
        return item ? toPaper(uid, item) : null
      })
      .filter((paper): paper is SourcePaper => paper !== null)
  },
}
