import type { SearchRequest, SourceClient, SourceContext, SourcePaper } from './types'
import { xmlAttr, xmlBlocks, xmlText } from './xml'

const VERSION = /v\d+$/

function yearOf(published: string | undefined): number {
  const match = published?.match(/^(\d{4})/)
  return match ? Number(match[1]) : 0
}

function toPaper(entry: string): SourcePaper | null {
  const title = xmlText(entry, 'title')
  if (!title) return null
  const rawId = xmlText(entry, 'id') ?? ''
  const arxivId = rawId.split('/').pop()?.replace(VERSION, '') || undefined
  const pdfTag = [...entry.matchAll(/<link\b[^>]*>/gi)]
    .map((m) => m[0])
    .find((tag) => xmlAttr(tag, 'title')?.toLowerCase() === 'pdf')
  const authors = xmlBlocks(entry, 'author')
    .map((author) => xmlText(author, 'name'))
    .filter((name): name is string => Boolean(name))
  return {
    arxivId,
    title,
    year: yearOf(xmlText(entry, 'published')),
    authors,
    abstract: xmlText(entry, 'summary'),
    oaPdfUrl: pdfTag ? xmlAttr(pdfTag, 'href') : undefined,
    sources: ['arxiv'],
    sourceIds: arxivId ? { arxiv: arxivId } : undefined,
  }
}

export const arxivClient: SourceClient = {
  id: 'arxiv',

  async search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]> {
    const parts = [`all:${req.text}`]
    if (req.yearFrom !== undefined || req.yearTo !== undefined) {
      const from = `${req.yearFrom ?? 1990}01010000`
      const to = `${req.yearTo ?? new Date().getFullYear()}12312359`
      parts.push(`submittedDate:[${from} TO ${to}]`)
    }
    const params = new URLSearchParams({
      search_query: parts.join(' AND '),
      start: '0',
      max_results: String(Math.max(1, req.limit)),
    })
    const xml = await ctx.http.getText(
      'arxiv',
      `https://export.arxiv.org/api/query?${params.toString()}`,
      { signal: req.signal ?? ctx.signal },
    )
    return xmlBlocks(xml, 'entry')
      .map(toPaper)
      .filter((paper): paper is SourcePaper => paper !== null)
  },
}
