import type { AppSettings, SecretId } from '@libre/contracts'
import { describe, expect, it, vi } from 'vitest'
import { arxivClient } from '../src/sources/arxiv'
import { coreClient } from '../src/sources/core'
import { crossrefClient } from '../src/sources/crossref'
import { dblpClient } from '../src/sources/dblp'
import { pubmedClient } from '../src/sources/pubmed'
import type { SourceContext } from '../src/sources/types'
import { unpaywallLookup } from '../src/sources/unpaywall'

function ctx(
  get: ReturnType<typeof vi.fn>,
  settings: AppSettings = {},
  secret: (id: SecretId) => string | null = () => null,
): SourceContext {
  return { http: { get, getText: get } as never, settings, secret }
}

const request = { text: 'graph', yearFrom: 2020, yearTo: 2024, limit: 10 }

const arxivXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2401.12345v2</id>
    <published>2024-01-23T00:00:00Z</published>
    <title>Graphs &amp; Things</title>
    <summary>A study of graphs.</summary>
    <author><name>Ada Lovelace</name></author>
    <author><name>Alan Turing</name></author>
    <link title="pdf" href="http://arxiv.org/pdf/2401.12345v2" rel="related" type="application/pdf"/>
  </entry>
</feed>`

describe('arxiv client', () => {
  it('parses entries, strips the version and applies the submitted date filter', async () => {
    const get = vi.fn(async (_source: string, _url: string) => arxivXml)
    const papers = await arxivClient.search(request, ctx(get))
    expect(papers).toEqual([
      expect.objectContaining({
        arxivId: '2401.12345',
        title: 'Graphs & Things',
        year: 2024,
        authors: ['Ada Lovelace', 'Alan Turing'],
        abstract: 'A study of graphs.',
        oaPdfUrl: 'http://arxiv.org/pdf/2401.12345v2',
        sources: ['arxiv'],
      }),
    ])
    expect(String(get.mock.calls[0][1])).toContain('submittedDate')
  })
})

const crossrefBody = {
  message: {
    items: [
      {
        DOI: '10.1234/ABC',
        title: ['A Paper'],
        author: [{ given: 'Ada', family: 'Lovelace' }],
        published: { 'date-parts': [[2021, 5, 1]] },
        'container-title': ['Journal'],
        abstract: '<jats:p>Abstract text</jats:p>',
        link: [{ URL: 'https://x/p.pdf', 'content-type': 'application/pdf' }],
      },
    ],
  },
}

describe('crossref client', () => {
  it('maps metadata and a PDF link', async () => {
    const get = vi.fn(async (_source: string, _url: string) => crossrefBody)
    const papers = await crossrefClient.search(request, ctx(get))
    expect(papers[0]).toMatchObject({
      doi: '10.1234/abc',
      title: 'A Paper',
      year: 2021,
      authors: ['Ada Lovelace'],
      venue: 'Journal',
      abstract: 'Abstract text',
      oaPdfUrl: 'https://x/p.pdf',
      sources: ['crossref'],
    })
    expect(String(get.mock.calls[0][1])).toContain('from-pub-date:2020-01-01')
  })
})

describe('pubmed client', () => {
  it('searches ids then summaries', async () => {
    const get = vi.fn(async (_source: string, url: string) => {
      if (url.includes('esearch')) return { esearchresult: { idlist: ['123'] } }
      return {
        result: {
          uids: ['123'],
          '123': {
            title: 'A Paper',
            pubdate: '2022 Mar',
            authors: [{ name: 'Lovelace A' }],
            source: 'J',
            fulljournalname: 'Journal',
            articleids: [{ idtype: 'doi', value: '10.1/ABC' }],
          },
        },
      }
    })
    const papers = await pubmedClient.search(request, ctx(get))
    expect(papers[0]).toMatchObject({
      pmid: '123',
      doi: '10.1/abc',
      title: 'A Paper',
      year: 2022,
      authors: ['Lovelace A'],
      venue: 'J',
      sources: ['pubmed'],
    })
    expect(get).toHaveBeenCalledTimes(2)
  })
})

const dblpBody = {
  result: {
    hits: {
      hit: [
        {
          info: {
            title: 'A Paper.',
            authors: { author: [{ text: 'Ada Lovelace' }, { text: 'Alan Turing' }] },
            year: '2023',
            venue: 'Conf',
            doi: '10.1/ABC',
            key: 'conf/x',
          },
        },
        {
          info: {
            title: 'Old Paper',
            authors: { author: 'Old Author' },
            year: '1999',
            venue: 'Conf',
          },
        },
      ],
    },
  },
}

describe('dblp client', () => {
  it('maps hits and filters years locally', async () => {
    const get = vi.fn(async () => dblpBody)
    const papers = await dblpClient.search(request, ctx(get))
    expect(papers).toHaveLength(1)
    expect(papers[0]).toMatchObject({
      doi: '10.1/abc',
      title: 'A Paper',
      year: 2023,
      authors: ['Ada Lovelace', 'Alan Turing'],
      venue: 'Conf',
      sources: ['dblp'],
      sourceIds: { dblp: 'conf/x' },
    })
  })
})

describe('core client', () => {
  it('does nothing without a key', async () => {
    const get = vi.fn()
    expect(await coreClient.search(request, ctx(get))).toEqual([])
    expect(get).not.toHaveBeenCalled()
  })

  it('sends the key in the Authorization header', async () => {
    const get = vi.fn(async (_source: string, _url: string, _opts?: unknown) => ({
      results: [
        {
          id: 7,
          title: 'A Paper',
          yearPublished: 2023,
          authors: [{ name: 'Ada' }],
          abstract: 'Abs',
          doi: '10.1/ABC',
          downloadUrl: 'https://x/p.pdf',
          publisher: 'Uni',
        },
      ],
    }))
    const papers = await coreClient.search(
      request,
      ctx(get, {}, (id) => (id === 'core' ? 'core-key' : null)),
    )
    expect(papers[0]).toMatchObject({
      doi: '10.1/abc',
      title: 'A Paper',
      year: 2023,
      authors: ['Ada'],
      oaPdfUrl: 'https://x/p.pdf',
      sources: ['core'],
      sourceIds: { core: '7' },
    })
    expect(get.mock.calls[0][2]).toMatchObject({
      headers: { Authorization: 'Bearer core-key' },
    })
  })
})

describe('unpaywall', () => {
  it('does nothing without an email setting', async () => {
    const get = vi.fn()
    expect(await unpaywallLookup('10.1/abc', ctx(get))).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('looks a DOI up and returns the best PDF', async () => {
    const get = vi.fn(async (_source: string, _url: string) => ({
      best_oa_location: { url_for_pdf: 'https://x/p.pdf', url: 'https://x/landing' },
    }))
    const result = await unpaywallLookup('10.1/abc', ctx(get, { unpaywallEmail: 'me@example.com' }))
    expect(result).toEqual({ pdfUrl: 'https://x/p.pdf', landingUrl: 'https://x/landing' })
    expect(String(get.mock.calls[0][1])).toContain('email=me%40example.com')
  })
})
