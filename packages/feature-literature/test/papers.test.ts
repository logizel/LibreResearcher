import { paperDedupKey } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { listStoredPapers, savePapers } from '../src/db/papers'
import { setup } from './setup'

const base = {
  title: 'A Paper',
  year: 2023,
  authors: ['Ada Lovelace'],
  sources: ['openalex'] as const,
}

describe('paper store', () => {
  it('merges the same DOI from three sources into one row with a stable id', () => {
    const { project } = setup()
    const first = savePapers({ db: project.db }, [
      { ...base, doi: '10.1/ABC', sources: ['openalex'] },
      { ...base, doi: 'https://doi.org/10.1/abc', title: 'a paper', sources: ['crossref'] },
      { ...base, doi: '10.1/abc', sources: ['semanticscholar'] },
    ])
    expect(first).toHaveLength(1)
    expect(first[0].sources.sort()).toEqual(['crossref', 'openalex', 'semanticscholar'])
    const again = savePapers({ db: project.db }, [{ ...base, doi: '10.1/abc', sources: ['arxiv'] }])
    expect(again[0].id).toBe(first[0].id)
    expect(listStoredPapers(project.db)).toHaveLength(1)
  })

  it('falls back to title, year and first author when there is no id', () => {
    const { project } = setup()
    const a = savePapers({ db: project.db }, [
      { ...base, title: 'Graphs: A Study!', authors: ['Ada Lovelace'], sources: ['dblp'] },
    ])
    const b = savePapers({ db: project.db }, [
      { ...base, title: 'graphs a study', authors: ['Ada Lovelace'], sources: ['core'] },
    ])
    expect(paperDedupKey(a[0])).toBe(paperDedupKey(b[0]))
    expect(b[0].id).toBe(a[0].id)
  })
})
