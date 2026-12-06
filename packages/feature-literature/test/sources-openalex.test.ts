import { describe, expect, it, vi } from 'vitest'
import { openAlexClient } from '../src/sources/openalex'
import type { SourceContext } from '../src/sources/types'

const work = {
  id: 'https://openalex.org/W1',
  doi: 'https://doi.org/10.1234/ABC',
  title: 'A Paper',
  publication_year: 2023,
  authorships: [{ author: { display_name: 'Ada Lovelace' } }],
  primary_location: { source: { display_name: 'Journal' }, pdf_url: 'https://x/p.pdf' },
  abstract_inverted_index: { We: [0], study: [1], graphs: [2] },
  ids: { pmid: 'https://pubmed.ncbi.nlm.nih.gov/123' },
}

function ctx(
  get: ReturnType<typeof vi.fn> = vi.fn(async (_source: string, _url: string) => ({
    results: [work],
  })),
): SourceContext {
  return { http: { get } as never, secret: () => null, settings: {} }
}

describe('openalex client', () => {
  it('maps a work and applies the year filter', async () => {
    const get = vi.fn(async (_source: string, _url: string) => ({ results: [work] }))
    const papers = await openAlexClient.search(
      { text: 'graph learning', yearFrom: 2020, yearTo: 2024, limit: 10 },
      ctx(get),
    )
    expect(papers).toEqual([
      expect.objectContaining({
        doi: '10.1234/abc',
        title: 'A Paper',
        year: 2023,
        authors: ['Ada Lovelace'],
        venue: 'Journal',
        abstract: 'We study graphs',
        oaPdfUrl: 'https://x/p.pdf',
        sources: ['openalex'],
        sourceIds: { openalex: 'W1' },
      }),
    ])
    const url = String(get.mock.calls[0][1])
    expect(url).toContain('from_publication_date:2020-01-01')
    expect(url).toContain('to_publication_date:2024-12-31')
  })

  it('returns references and citing papers', async () => {
    const get = vi.fn(async (_source: string, url: string) => {
      if (url.includes('filter=openalex_id:')) return { results: [work] }
      if (url.includes('cites:')) return { results: [work] }
      return { results: [{ ...work, referenced_works: ['https://openalex.org/W2'] }] }
    })
    const citations = openAlexClient.citations
    if (!citations) throw new Error('openalex client must support citations')
    const result = await citations(
      {
        id: 'pap_1',
        doi: '10.1234/abc',
        title: 'A',
        year: 2023,
        authors: [],
        sources: [],
      } as never,
      ctx(get),
    )
    expect(result.references).toHaveLength(1)
    expect(result.citing).toHaveLength(1)
  })
})
