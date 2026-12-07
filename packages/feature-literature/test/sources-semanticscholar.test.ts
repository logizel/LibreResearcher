import { describe, expect, it, vi } from 'vitest'
import { semanticScholarClient } from '../src/sources/semanticscholar'
import type { SourceContext } from '../src/sources/types'

const paper = {
  paperId: 'S2',
  title: 'A Paper',
  year: 2022,
  authors: [{ name: 'Ada Lovelace' }],
  venue: 'Conf',
  abstract: 'Abstract',
  externalIds: { DOI: '10.1/ABC', ArXiv: '2201.00001' },
  openAccessPdf: { url: 'https://x/p.pdf' },
}

function ctx(get: ReturnType<typeof vi.fn>, key: string | null = 'key-123'): SourceContext {
  return {
    http: { get } as never,
    secret: (id) => (id === 'semanticScholar' ? key : null),
    settings: {},
  }
}

describe('semantic scholar client', () => {
  it('maps a search hit and sends the key in a header', async () => {
    const get = vi.fn(async (_source: string, _url: string, _opts?: unknown) => ({
      data: [paper],
    }))
    const papers = await semanticScholarClient.search(
      { text: 'graph', yearFrom: 2020, yearTo: 2024, limit: 5 },
      ctx(get),
    )
    expect(papers[0]).toMatchObject({
      doi: '10.1/abc',
      arxivId: '2201.00001',
      sources: ['semanticscholar'],
      sourceIds: { semanticscholar: 'S2' },
    })
    expect(get.mock.calls[0][2]).toMatchObject({
      headers: { 'x-api-key': 'key-123' },
    })
    expect(String(get.mock.calls[0][1])).toContain('year=2020-2024')
  })

  it('returns references and citing papers by DOI', async () => {
    const get = vi.fn(async (_source: string, url: string) => {
      if (url.includes('/references')) return { data: [{ citedPaper: paper }] }
      return { data: [{ citingPaper: paper }] }
    })
    const citations = semanticScholarClient.citations
    if (!citations) throw new Error('semantic scholar client must support citations')
    const result = await citations(
      { id: 'pap_1', doi: '10.1/abc', title: 'A', year: 2022, authors: [], sources: [] } as never,
      ctx(get),
    )
    expect(result.references).toHaveLength(1)
    expect(result.citing).toHaveLength(1)
    expect(String(get.mock.calls[0][1])).toContain('DOI:10.1/abc/references')
  })

  it('treats a paper Semantic Scholar does not know as one without citations', async () => {
    const get = vi.fn(async () => {
      throw new Error('semanticscholar answered HTTP 404')
    })
    const citations = semanticScholarClient.citations
    if (!citations) throw new Error('semantic scholar client must support citations')
    const result = await citations(
      { id: 'pap_1', doi: '10.1/abc', title: 'A', year: 2022, authors: [], sources: [] } as never,
      ctx(get),
    )
    expect(result).toEqual({ references: [], citing: [] })
  })
})
