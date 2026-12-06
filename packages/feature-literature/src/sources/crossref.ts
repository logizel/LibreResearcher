import type { SearchRequest, SourceClient, SourceContext, SourcePaper } from './types'

interface CrossrefItem {
  DOI?: string | null
  title?: string[] | null
  author?: { given?: string | null; family?: string | null; name?: string | null }[] | null
  published?: { 'date-parts'?: number[][] | null } | null
  issued?: { 'date-parts'?: number[][] | null } | null
  'container-title'?: string[] | null
  abstract?: string | null
  link?: { URL?: string | null; 'content-type'?: string | null }[] | null
}

interface CrossrefList {
  message?: { items?: CrossrefItem[] | null } | null
}

function yearOf(item: CrossrefItem): number {
  return item.published?.['date-parts']?.[0]?.[0] ?? item.issued?.['date-parts']?.[0]?.[0] ?? 0
}

function authorsOf(item: CrossrefItem): string[] {
  return (item.author ?? [])
    .map((a) => a.name?.trim() || [a.given, a.family].filter(Boolean).join(' ').trim())
    .filter((name): name is string => Boolean(name))
}

function stripTags(text: string | null | undefined): string | undefined {
  const value = text
    ?.replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return value || undefined
}

function toPaper(item: CrossrefItem): SourcePaper | null {
  const title = item.title?.[0]?.trim()
  if (!title) return null
  const doi = item.DOI?.trim().toLowerCase() || undefined
  const pdf = item.link?.find((l) => l['content-type'] === 'application/pdf')?.URL
  return {
    doi,
    title,
    year: yearOf(item),
    authors: authorsOf(item),
    venue: item['container-title']?.[0] ?? undefined,
    abstract: stripTags(item.abstract),
    oaPdfUrl: pdf ?? undefined,
    sources: ['crossref'],
  }
}

export const crossrefClient: SourceClient = {
  id: 'crossref',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const params = new URLSearchParams({
      query: req.text,
      rows: String(Math.max(1, req.limit)),
    })
    let url = `https://api.crossref.org/works?${params.toString()}`
    const filters: string[] = []
    if (req.yearFrom !== undefined) filters.push(`from-pub-date:${req.yearFrom}-01-01`)
    if (req.yearTo !== undefined) filters.push(`until-pub-date:${req.yearTo}-12-31`)
    if (filters.length > 0) url += `&filter=${filters.join(',')}`
    if (ctx.settings.unpaywallEmail) {
      url += `&mailto=${encodeURIComponent(ctx.settings.unpaywallEmail)}`
    }

    const data = await ctx.http.get<CrossrefList>('crossref', url, {
      signal: req.signal ?? ctx.signal,
    })
    return (data.message?.items ?? [])
      .map(toPaper)
      .filter((paper): paper is SourcePaper => paper !== null)
  },
}
