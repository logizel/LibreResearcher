import type { PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { createTransformersReranker, RERANK_BATCH } from '../src/processing/rerank'

describe('createTransformersReranker', () => {
  it('scores passages a few at a time and keeps one score per passage, in order', async () => {
    const calls: string[][] = []
    const reranker = createTransformersReranker({
      dataDir: '/tmp/unused',
      load: async () => async (_query, texts) => {
        calls.push(texts)
        return texts.map((text) => Number(text))
      },
    })
    const passages = Array.from({ length: 20 }, (_, i) => ({
      id: `pas_${i}` as PassageId,
      text: String(i),
    }))
    const scores = await reranker.rank('query', passages)
    expect(scores).toEqual(passages.map((_, i) => i))
    expect(calls.map((batch) => batch.length)).toEqual([RERANK_BATCH, RERANK_BATCH, 4])
  })
})
