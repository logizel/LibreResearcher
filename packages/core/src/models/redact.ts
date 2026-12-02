import { type LanguageModel, wrapLanguageModel } from 'ai'
import type { KeyRedactor } from '../keys/redact'

/**
 * The same model, with API keys removed from everything it returns or throws. Replies are cleaned
 * too, because the AI SDK copies them into errors it raises later (an unreadable answer, say).
 */
export function redactModel(model: LanguageModel, redactor: KeyRedactor): LanguageModel {
  if (typeof model === 'string') return model
  const clean = <T>(value: T): T => redactor.redactValue(value) as T

  async function cleaned<T>(call: () => PromiseLike<T>, then: (result: T) => T): Promise<T> {
    try {
      return then(await call())
    } catch (e) {
      throw clean(e)
    }
  }

  /** Cleans each part, and the error if the stream breaks. */
  function cleanStream<T>(source: ReadableStream<T>): ReadableStream<T> {
    const reader = source.getReader()
    return new ReadableStream<T>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read()
          if (done) controller.close()
          else controller.enqueue(clean(value))
        } catch (e) {
          controller.error(clean(e))
        }
      },
      cancel: (reason) => reader.cancel(reason),
    })
  }

  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: ({ doGenerate }) => cleaned(doGenerate, clean),
      wrapStream: ({ doStream }) =>
        cleaned(doStream, ({ stream, ...rest }) => ({
          ...clean(rest),
          stream: cleanStream(stream),
        })),
    },
  })
}
