import type { LanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

const DEFAULT_RESPONSE = 'fake response'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const finishReason = { unified: 'stop', raw: 'stop' } as const

/**
 * Offline stand-in for a language model. Returns `script` entries in order, then
 * `'fake response'`. Entries may be JSON text, so `generateObject` works too.
 */
export function createFakeModel(script: string[] = []): LanguageModel {
  let next = 0
  const nextText = () => script[next++] ?? DEFAULT_RESPONSE
  return new MockLanguageModelV4({
    provider: 'fake',
    modelId: 'fake',
    doGenerate: async () => ({
      content: [{ type: 'text', text: nextText() }],
      finishReason,
      usage,
      warnings: [],
    }),
    doStream: async () => {
      const text = nextText()
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            controller.enqueue({ type: 'text-start', id: '0' })
            controller.enqueue({ type: 'text-delta', id: '0', delta: text })
            controller.enqueue({ type: 'text-end', id: '0' })
            controller.enqueue({ type: 'finish', finishReason, usage })
            controller.close()
          },
        }),
      }
    },
  })
}
