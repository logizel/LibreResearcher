import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalModelThread } from '../src'

// Downloads two small models (about 50 MB) from Hugging Face, so it runs only when asked:
//   LR_MODELS_REAL=1 pnpm test packages/core/test/localThread.real.test.ts
// It checks that the thread gives exactly what the same models give in this thread. Core does not
// depend on transformers, so it is found where the literature area has it.
const transformersPath = createRequire(
  new URL('../../feature-literature/package.json', import.meta.url),
).resolve('@huggingface/transformers')

describe.runIf(process.env.LR_MODELS_REAL === '1')('local model thread, real models', () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-models-'))
  const thread = createLocalModelThread({
    transformersUrl: pathToFileURL(transformersPath).href,
    cacheDir,
  })
  afterAll(async () => {
    await thread.close()
    fs.rmSync(cacheDir, { recursive: true, force: true })
  })

  it('embeds exactly like the model in this thread', { timeout: 300_000 }, async () => {
    const texts = ['sparse attention for long documents', 'a recipe for bread']
    const opts = { pooling: 'mean', normalize: true } as const
    const out = await thread.embed('Xenova/all-MiniLM-L6-v2', texts, { ...opts, dtype: 'q8' })
    expect(out.dims).toEqual([2, 384])

    const { env, pipeline } = await import(transformersPath)
    env.cacheDir = cacheDir
    const here = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8' })
    const expected = await here(texts, opts)
    expect([...out.data]).toEqual([...(expected.data as Float32Array)])
  })

  it('ranks a related passage above an unrelated one', { timeout: 300_000 }, async () => {
    const rows = await thread.scorePairs(
      'Xenova/ms-marco-MiniLM-L-6-v2',
      'how do plants make food',
      [
        'Photosynthesis turns light, water and carbon dioxide into sugar in plant leaves.',
        'The stock market fell on Tuesday.',
      ],
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]?.[0]).toBeGreaterThan(rows[1]?.[0] ?? Number.POSITIVE_INFINITY)
  })
})
