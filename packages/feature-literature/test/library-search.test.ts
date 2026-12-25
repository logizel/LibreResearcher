import type { PaperId, PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { replacePassages } from '../src/db/passages'
import { searchLibrary } from '../src/search/library'
import { setup } from './setup'

const embedder = {
  dimensions: 384,
  embed: async (texts: string[]) =>
    texts.map((_, i) => {
      const v = new Float32Array(384)
      v[i % 384] = 1
      return v
    }),
}

const passage = (text: string, hidden = false) => ({
  text,
  page: 1,
  bbox: [0, 0, 100, 20] as [number, number, number, number],
  hidden,
  kind: 'text' as const,
})

describe('searchLibrary', () => {
  it('merges keyword and meaning candidates, hides hidden text, and follows the reranker', async () => {
    const { project } = setup()
    const paperId = 'pap_00000000-0000-4000-8000-000000000001' as PaperId
    const saved = await replacePassages(
      { db: project.db },
      paperId,
      [passage('Deep learning'), passage('Graph neural networks'), passage('Graph secrets', true)],
      embedder,
    )
    const reranker = {
      rank: async (_query: string, candidates: { id: PassageId; text: string }[]) =>
        candidates.map((candidate) => (candidate.id === saved[0].id ? 0.9 : 0.1)),
    }

    const hits = await searchLibrary({ db: project.db }, { text: 'graph' }, { embedder, reranker })

    expect(hits.map((hit) => hit.passage.id)).toEqual([saved[0].id, saved[1].id])
    expect(hits.every((hit) => typeof hit.score === 'number')).toBe(true)
    expect(hits.some((hit) => hit.passage.id === saved[2].id)).toBe(false)
  })

  it('returns at least 8 passages even when asked for fewer', async () => {
    const { project } = setup()
    const paperId = 'pap_00000000-0000-4000-8000-000000000002' as PaperId
    const passages = Array.from({ length: 10 }, (_, i) => passage(`Graph paper ${i}`))
    await replacePassages({ db: project.db }, paperId, passages, embedder)

    const hits = await searchLibrary({ db: project.db }, { text: 'graph', limit: 1 }, { embedder })

    expect(hits).toHaveLength(8)
    expect(hits.every((hit) => hit.passage.id.length > 0)).toBe(true)
  })

  it('finds passages of one paper that the whole library would crowd out', async () => {
    const { project } = setup()
    // Everything that starts with "graph" is alike; the rest is far from it.
    const embedder = {
      dimensions: 384,
      embed: async (texts: string[]) =>
        texts.map((text) => {
          const v = new Float32Array(384)
          v[text.startsWith('graph') ? 0 : 1] = 1
          return v
        }),
    }
    const others = 'pap_00000000-0000-4000-8000-000000000003' as PaperId
    const wanted = 'pap_00000000-0000-4000-8000-000000000004' as PaperId
    await replacePassages(
      { db: project.db },
      others,
      Array.from({ length: 120 }, () => passage('graph graph graph')),
      embedder,
    )
    // A long passage that says it once ranks below all of the others.
    const long = passage(`${'words about something else '.repeat(30)} graph`)
    const filler = Array.from({ length: 3 }, () => passage('unrelated'))
    const saved = await replacePassages({ db: project.db }, wanted, [...filler, long], embedder)

    const hits = await searchLibrary(
      { db: project.db },
      { text: 'graph', paperIds: [wanted] },
      { embedder },
    )

    expect(hits.map((h) => h.passage.id)).toContain(saved[3]?.id)
    expect(hits.every((h) => h.passage.paperId === wanted)).toBe(true)
  })
})
