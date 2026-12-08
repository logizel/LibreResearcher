import { describe, expect, it } from 'vitest'
import { mergeSourcePapers, savePapers } from '../src/db/papers'
import { lit_Papers } from '../src/db/schema'
import type { SourcePaper } from '../src/sources/types'
import { setup } from './setup'

const TITLE = 'CroSearch-R1: Better Leveraging Cross-Lingual Knowledge for RAG'

const published: SourcePaper = {
  doi: '10.1145/3805712.3809921',
  title: TITLE,
  year: 2026,
  authors: ['Rui Qi', 'Fengran Mo'],
  venue: 'SIGIR',
  sources: ['openalex'],
}
const preprint: SourcePaper = {
  arxivId: '2601.00001v2',
  title: 'CroSearch-R1: better leveraging cross-lingual knowledge for RAG.',
  year: 2025,
  authors: ['R. Qi'],
  abstract: 'We propose CroSearch-R1.',
  oaPdfUrl: 'https://arxiv.org/pdf/2601.00001',
  sources: ['arxiv'],
}

describe('papers that are the same work under other ids', () => {
  it('merges a preprint and its published version found in one search', () => {
    const merged = mergeSourcePapers([published, preprint])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({
      doi: published.doi,
      arxivId: preprint.arxivId,
      abstract: preprint.abstract,
      oaPdfUrl: preprint.oaPdfUrl,
      sources: ['openalex', 'arxiv'],
    })
  })

  it('merges into the stored paper when a later search finds the other version', () => {
    const { project } = setup()
    const [first] = savePapers({ db: project.db }, [published])
    const [second] = savePapers({ db: project.db }, [preprint])
    expect(second?.id).toBe(first?.id)
    expect(project.db.select().from(lit_Papers).all()).toHaveLength(1)
    expect(second?.sources).toEqual(['openalex', 'arxiv'])
  })

  it('keeps works apart when the years are far apart or the title is short', () => {
    const later = { ...preprint, arxivId: undefined, doi: '10.1/later', year: 2030 }
    expect(mergeSourcePapers([published, later])).toHaveLength(2)
    const short = (doi: string): SourcePaper => ({
      doi,
      title: 'Introduction',
      year: 2024,
      authors: ['Ada Lovelace'],
      sources: ['crossref'],
    })
    expect(mergeSourcePapers([short('10.1/a'), short('10.1/b')])).toHaveLength(2)
  })
})
