import type { Paper } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { rankPapers } from '../src/search/ranker'

const paper = (title: string): Paper => ({
  id: title as never,
  title,
  year: 2024,
  authors: [],
  sources: ['openalex'],
})

describe('rankPapers', () => {
  it('moves papers like the included ones to the top', () => {
    const labeled = [
      { paper: paper('Graph neural networks for molecules'), included: true },
      { paper: paper('Graph representation learning'), included: true },
      { paper: paper('Protein folding with transformers'), included: false },
      { paper: paper('Protein structure prediction'), included: false },
    ]
    const ranked = rankPapers(
      [paper('Protein folding again'), paper('Graph neural networks at scale')],
      labeled,
    )
    expect(ranked.map((p) => p.title)).toEqual([
      'Graph neural networks at scale',
      'Protein folding again',
    ])
  })

  it('keeps the input order when nothing is labeled', () => {
    const papers = [paper('B'), paper('A')]
    expect(rankPapers(papers, []).map((p) => p.title)).toEqual(['B', 'A'])
  })
})
