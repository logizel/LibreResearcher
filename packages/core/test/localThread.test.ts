import { performance } from 'node:perf_hooks'
import { afterEach, describe, expect, it } from 'vitest'
import { createLocalModelThread, type LocalModelThread, localModelThread } from '../src'

// Already a file: URL. Going through `.pathname` breaks on Windows (`/D:/...`).
const transformersUrl = new URL('./fixtures/fake-transformers/index.mjs', import.meta.url).href
const opts = { transformersUrl, cacheDir: '/data/models' }
const embedOpts = { pooling: 'mean', normalize: true, dtype: 'q8' } as const

const threads: LocalModelThread[] = []
const thread = () => {
  const t = createLocalModelThread(opts)
  threads.push(t)
  return t
}
afterEach(async () => {
  await Promise.all(threads.splice(0).map((t) => t.close()))
})

describe('local model thread', () => {
  it('embeds texts and returns a flat array with its shape', async () => {
    const out = await thread().embed('m', ['ab', 'abcd'], embedOpts)
    expect(out.data).toBeInstanceOf(Float32Array)
    expect(out.dims).toEqual([2, 3])
    // Length, models loaded, and the call options (normalize) reached the model.
    expect([...out.data]).toEqual([2, 1, 1, 4, 1, 1])
  })

  it('loads a model once, also for calls at the same time', async () => {
    const t = thread()
    const [a, b] = await Promise.all([
      t.embed('m', ['x'], embedOpts),
      t.embed('m', ['y'], embedOpts),
    ])
    const c = await t.embed('m', ['z'], embedOpts)
    expect([a.data[1], b.data[1], c.data[1]]).toEqual([1, 1, 1])
  })

  it('scores (query, text) pairs with a cross-encoder', async () => {
    const rows = await thread().scorePairs('ce', 'q', ['a', 'bb'])
    // "q|a" and "q|bb"; local models are switched off, so only downloads are used.
    expect(rows).toEqual([
      [3, 0],
      [4, 0],
    ])
  })

  it('keeps models where it is told', async () => {
    await expect(thread().embed('where', ['x'], embedOpts)).rejects.toThrow('cache: /data/models')
  })

  it('passes errors back, keeps going, and retries a model that failed to load', async () => {
    const t = thread()
    await expect(t.embed('m', ['throw'], embedOpts)).rejects.toThrow('bad input')
    await expect(t.embed('missing', ['x'], embedOpts)).rejects.toThrow('model not found')
    expect((await t.embed('m', ['ok'], embedOpts)).dims).toEqual([1, 3])
  })

  it('fails waiting calls when the thread dies, and starts a new one for the next call', async () => {
    const t = thread()
    await Promise.all([
      expect(t.embed('m', ['crash'], embedOpts)).rejects.toThrow(
        'The local model thread stopped (exit code 7).',
      ),
      expect(t.embed('m', ['x'], embedOpts)).rejects.toThrow('stopped'),
    ])
    // A new thread: the model is loaded again.
    expect((await t.embed('m', ['again'], embedOpts)).data[1]).toBe(1)
  })

  it('close fails waiting calls, and a later call starts again', async () => {
    const t = thread()
    const waiting = expect(t.embed('m', ['busy'], embedOpts)).rejects.toThrow(
      'The local model thread was closed.',
    )
    await t.close()
    await waiting
    expect((await t.embed('m', ['x'], embedOpts)).dims).toEqual([1, 3])
  })

  it('leaves the calling thread free while the model works', async () => {
    const t = thread()
    await t.embed('m', ['warm up'], embedOpts)
    let last = performance.now()
    let worst = 0
    const timer = setInterval(() => {
      const now = performance.now()
      worst = Math.max(worst, now - last)
      last = now
    }, 5)
    // Three calls that each keep the model's thread busy for 300 ms.
    await Promise.all([1, 2, 3].map(() => t.embed('m', ['busy'], embedOpts)))
    clearInterval(timer)
    expect(worst).toBeLessThan(100)
  })

  it('gives every caller with the same options the same thread', () => {
    expect(localModelThread(opts)).toBe(localModelThread({ ...opts }))
    expect(localModelThread(opts)).not.toBe(localModelThread({ ...opts, cacheDir: '/other' }))
  })
})
