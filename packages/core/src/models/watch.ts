import type { ModelRef, ModelRegistry } from '@libre/contracts'
import { type LanguageModel, type LanguageModelMiddleware, wrapLanguageModel } from 'ai'

/**
 * How long one call to a model may take. Free models answer slowly, a long answer in ten minutes
 * or more, so the limit only ends calls that would never have come back.
 */
export const MODEL_CALL_MS = 20 * 60_000
/** From here on the researcher is told that the job waits for the model, once a minute. */
const TELL_AFTER_MS = 2 * 60_000

export class ModelTimeoutError extends Error {
  constructor(modelId: string, ms: number) {
    super(`${modelId} gave no answer in ${Math.round(ms / 60_000)} minutes, so the call was ended.`)
    this.name = 'ModelTimeoutError'
  }
}

export interface WatchOptions {
  /** Called once a minute while a call takes long. */
  onWait(modelId: string, minutes: number): void
  /**
   * Called for each call that failed, with how long it took. The AI SDK repeats such a call by
   * itself, so without this nobody would learn that an hour went into calls that broke off.
   */
  onFail?(ref: ModelRef, e: unknown, seconds: number): void
  callMs?: number
  tellAfterMs?: number
  tellEveryMs?: number
}

/** Runs one call with a time limit, and says so while it takes long. */
async function watched<T>(
  ref: ModelRef,
  modelId: string,
  opts: WatchOptions,
  outer: AbortSignal | undefined,
  call: (signal: AbortSignal) => PromiseLike<T>,
): Promise<T> {
  const callMs = opts.callMs ?? MODEL_CALL_MS
  const limit = new AbortController()
  const started = Date.now()
  let every: NodeJS.Timeout | undefined
  const tell = () => opts.onWait(modelId, Math.round((Date.now() - started) / 60_000))
  const first = setTimeout(() => {
    tell()
    every = setInterval(tell, opts.tellEveryMs ?? 60_000)
  }, opts.tellAfterMs ?? TELL_AFTER_MS)
  let end: NodeJS.Timeout | undefined
  const late = new Promise<never>((_resolve, reject) => {
    end = setTimeout(() => {
      const error = new ModelTimeoutError(modelId, callMs)
      reject(error)
      limit.abort(error)
    }, callMs)
  })
  try {
    // A provider that ignores the signal must not hold the job either.
    return await Promise.race([
      call(outer ? AbortSignal.any([outer, limit.signal]) : limit.signal),
      late,
    ])
  } catch (e) {
    if (!outer?.aborted) opts.onFail?.(ref, e, Math.round((Date.now() - started) / 1000))
    throw e
  } finally {
    clearTimeout(first)
    clearInterval(every)
    clearTimeout(end)
  }
}

/** The same models, each call with a time limit and a message while it is slow. */
export function watchModels(models: ModelRegistry, opts: WatchOptions): ModelRegistry {
  const watch = (ref: ModelRef, model: LanguageModel): LanguageModel => {
    if (typeof model === 'string') return model
    const middleware: LanguageModelMiddleware = {
      wrapGenerate: ({ params, model: inner }) =>
        watched(ref, inner.modelId, opts, params.abortSignal, (abortSignal) =>
          inner.doGenerate({ ...params, abortSignal }),
        ),
    }
    return wrapLanguageModel({ model, middleware })
  }
  return {
    forAgent: (id) =>
      models.forAgent(id).map(({ ref, model }) => ({ ref, model: watch(ref, model) })),
  }
}
