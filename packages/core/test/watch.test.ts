import type { ModelRegistry } from '@libre/contracts'
import { APICallError, generateText } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { createFakeModel } from '../src/models/fake'
import { watchModels } from '../src/models/watch'

const ref = { providerId: 'p', modelId: 'slow' }
const registry = (model: ReturnType<ModelRegistry['forAgent']>[number]['model']) => ({
  forAgent: () => [{ ref, model }],
})
/** A provider that took the request and never answers, also not when it is cancelled. */
const silent = () =>
  new MockLanguageModelV4({ modelId: 'slow', doGenerate: () => new Promise<never>(() => {}) })

describe('watchModels', () => {
  it('ends a call that never comes back, and says so while it waits', async () => {
    const waits: string[] = []
    const [entry] = watchModels(registry(silent()), {
      onWait: (id) => waits.push(id),
      callMs: 60,
      tellAfterMs: 10,
      tellEveryMs: 10,
    }).forAgent('planner')
    if (!entry) throw new Error('no model')
    await expect(generateText({ model: entry.model, prompt: 'x' })).rejects.toThrow(
      /slow gave no answer/,
    )
    expect(waits.length).toBeGreaterThan(1)
    const before = waits.length
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(waits).toHaveLength(before)
  })

  it('leaves a quick answer alone', async () => {
    const waits: string[] = []
    const [entry] = watchModels(registry(createFakeModel(['hello'])), {
      onWait: (id) => waits.push(id),
    }).forAgent('planner')
    if (!entry) throw new Error('no model')
    expect((await generateText({ model: entry.model, prompt: 'x' })).text).toBe('hello')
    expect(entry.ref).toBe(ref)
    expect(waits).toEqual([])
  })

  it('reports a failed call, also when the next try works', async () => {
    let calls = 0
    const model = new MockLanguageModelV4({
      modelId: 'slow',
      doGenerate: async (options) => {
        if (calls++ === 0) {
          throw new APICallError({
            message: 'gateway timeout',
            url: 'https://example.org',
            requestBodyValues: {},
            statusCode: 504,
            isRetryable: true,
          })
        }
        return (createFakeModel(['hello']) as MockLanguageModelV4).doGenerate(options)
      },
    })
    const failures: unknown[] = []
    const [entry] = watchModels(registry(model), {
      onWait: () => {},
      onFail: (failed, e, seconds) => failures.push([failed, (e as Error).message, seconds]),
    }).forAgent('planner')
    if (!entry) throw new Error('no model')
    expect((await generateText({ model: entry.model, prompt: 'x' })).text).toBe('hello')
    expect(failures).toEqual([[ref, 'gateway timeout', 0]])
  }, 10_000)

  it('does not report a call that the job itself cancelled', async () => {
    const failures: unknown[] = []
    const [entry] = watchModels(registry(silent()), {
      onWait: () => {},
      onFail: (_ref, e) => failures.push(e),
      callMs: 100,
    }).forAgent('planner')
    if (!entry) throw new Error('no model')
    await expect(
      generateText({ model: entry.model, prompt: 'x', abortSignal: AbortSignal.timeout(10) }),
    ).rejects.toThrow()
    expect(failures).toEqual([])
  })
})
