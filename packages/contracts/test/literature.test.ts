import { describe, expect, it } from 'vitest'
import { EvidenceCellSchema, PaperSchema, PassageSchema, paperDedupKey } from '../src'
import { fixtures } from '../src/testing'

const base = { title: 'X', year: 2020, authors: ['A B'] }

describe('paperDedupKey', () => {
  it('prefers the lowercased doi', () => {
    const p = { ...base, doi: '10.1/ABC', arxivId: '2101.1v2' }
    expect(paperDedupKey(p)).toBe('doi:10.1/abc')
  })

  it('falls back to the arxiv id without its version', () => {
    expect(paperDedupKey({ ...base, arxivId: '2101.00001v3' })).toBe('arxiv:2101.00001')
  })

  it('strips doi url and doi: prefixes', () => {
    expect(paperDedupKey({ ...base, doi: 'https://doi.org/10.1/ABC' })).toBe('doi:10.1/abc')
    expect(paperDedupKey({ ...base, doi: 'http://dx.doi.org/10.1/ABC' })).toBe('doi:10.1/abc')
    expect(paperDedupKey({ ...base, doi: 'doi:10.1/ABC' })).toBe('doi:10.1/abc')
  })

  it('strips an arXiv: prefix', () => {
    expect(paperDedupKey({ ...base, arxivId: 'arXiv:2101.00001v2' })).toBe('arxiv:2101.00001')
  })

  it('treats hyphenated and spaced titles the same', () => {
    const a = paperDedupKey({ title: 'Deep-Nets', year: 2020, authors: ['Ada Lovelace'] })
    const b = paperDedupKey({ title: 'Deep Nets', year: 2020, authors: ['Ada Lovelace'] })
    expect(a).toBe(b)
  })

  it('falls back to the pmid', () => {
    expect(paperDedupKey({ ...base, pmid: '123456' })).toBe('pmid:123456')
  })

  it('falls back to normalized title, year and first author last name', () => {
    const p = { title: '  Deep  Nets!', year: 2020, authors: ['Ada Lovelace'] }
    expect(paperDedupKey(p)).toBe('tyfa:deep nets|2020|lovelace')
  })

  it('handles a paper with no authors', () => {
    expect(paperDedupKey({ title: 'Solo', year: 2021, authors: [] })).toBe('tyfa:solo|2021|')
  })
})

describe('literature schemas', () => {
  it('fixtures conform', () => {
    for (const p of fixtures.papers) expect(PaperSchema.parse(p)).toEqual(p)
    for (const p of fixtures.passages) expect(PassageSchema.parse(p)).toEqual(p)
    for (const c of fixtures.evidence) expect(EvidenceCellSchema.parse(c)).toEqual(c)
  })

  it('Passage bbox must be four numbers or null', () => {
    const p = fixtures.passages[0]
    expect(PassageSchema.safeParse({ ...p, bbox: [1, 2, 3] }).success).toBe(false)
    expect(PassageSchema.safeParse({ ...p, bbox: null }).success).toBe(true)
  })
})
