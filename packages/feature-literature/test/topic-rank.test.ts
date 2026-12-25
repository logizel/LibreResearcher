import type { Paper, PaperId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { mergeOrders, rankByTopic, topicScorer } from '../src/search/topic'

let n = 0
const paper = (title: string, abstract = '', sources: Paper['sources'] = ['openalex']): Paper => ({
  id: `pap_00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` as PaperId,
  title,
  abstract,
  year: 2023,
  authors: [],
  sources,
})
const query = {
  topic: 'Grokking in neural networks',
  queries: ['grokking neural network generalization', 'weight decay learning generalization'],
}

describe('rankByTopic', () => {
  // The grokking library: common words everywhere, the topic's own word in a few papers.
  const generic = Array.from({ length: 30 }, (_, i) =>
    paper(`Neural network generalization and weight decay for learning ${i}`, 'neural learning'),
  )
  const omnigrok = paper('Omnigrok: beyond algorithmic data', 'We study grokking.')
  const founding = paper('Overfitting on small algorithmic datasets', 'We call this grokking.')
  const library = [...generic, omnigrok, founding]

  it('puts a paper with the rare word of the topic above papers with only common words', () => {
    const top = rankByTopic(library, library, query)
      .slice(0, 2)
      .map((p) => p.title)
    expect(top.sort()).toEqual([omnigrok.title, founding.title].sort())
    expect(topicScorer(library, query).keyWord).toBe('grokking')
  })

  it('lifts the paper that the others cite, but not one off the topic', () => {
    const off = paper('ImageNet classification', 'Pictures.')
    const all = [...library, off]
    const cites = (id: PaperId) => generic.map((g) => ({ citingPaperId: g.id, citedPaperId: id }))
    const ranked = rankByTopic(all, all, query, [...cites(founding.id), ...cites(off.id)])
    expect(ranked[0]?.id).toBe(founding.id)
    expect(ranked.at(-1)?.id).toBe(off.id)
  })

  it('keeps the order when the topic says nothing', () => {
    expect(rankByTopic(library, library, { topic: '', queries: [] })).toEqual(library)
  })
})

describe('mergeOrders', () => {
  it('prefers a paper high in both orders', () => {
    const [a, b, c] = [paper('a'), paper('b'), paper('c')] as [Paper, Paper, Paper]
    expect(mergeOrders([a, b, c], [b, c, a])[0]).toBe(b)
  })
})
