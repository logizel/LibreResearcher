import { describe, expect, it } from 'vitest'
import { createTransformersEmbedder } from '../src/processing/embed'

describe('createTransformersEmbedder', () => {
  it('batches texts through the injected pipeline and returns one vector per text', async () => {
    const calls: string[][] = []
    const embedder = createTransformersEmbedder({
      dataDir: '/tmp/unused',
      load: async () => async (texts) => {
        calls.push(texts)
        const data = new Float32Array(texts.length * 384)
        data.fill(0.25)
        return { data, dims: [texts.length, 384] }
      },
    })
    expect(embedder.dimensions).toBe(384)
    const vectors = await embedder.embed(Array.from({ length: 18 }, (_, i) => `text ${i}`))
    expect(vectors).toHaveLength(18)
    expect(vectors[0]).toBeInstanceOf(Float32Array)
    expect(vectors[0]).toHaveLength(384)
    expect(calls.map((batch) => batch.length)).toEqual([16, 2])
  })
})
