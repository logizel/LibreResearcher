import { type LanguageModel, wrapLanguageModel } from 'ai'
import type { KeyRedactor } from '../keys/redact'

/**
 * The same model, with API keys removed from its errors: thrown ones, error parts in a stream, and
 * streams that break. Successful replies pass through unchanged.
 */
export function redactModel(model: LanguageModel, redactor: KeyRedactor): LanguageModel {
  if (typeof model === 'string') return model

  async function cleanErrors<T>(call: () => PromiseLike<T>): Promise<T> {
    try {
      return await call()
    } catch (e) {
      throw redactor.redactValue(e)
    }
  }

  function cleanStream<T extends { type: string }>(source: ReadableStream<T>): ReadableStream<T> {
    const cleanPart = (part: T): T =>
      part.type === 'error' && 'error' in part
        ? { ...part, error: redactor.redactValue(part.error) }
        : part
    const reader = source.getReader()
    return new ReadableStream<T>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read()
          if (done) controller.close()
          else controller.enqueue(cleanPart(value))
        } catch (e) {
          controller.error(redactor.redactValue(e))
        }
      },
      cancel: (reason) => reader.cancel(reason),
    })
  }

  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: ({ doGenerate }) => cleanErrors(doGenerate),
      async wrapStream({ doStream }) {
        const result = await cleanErrors(doStream)
        return { ...result, stream: cleanStream(result.stream) }
      },
    },
  })
}
