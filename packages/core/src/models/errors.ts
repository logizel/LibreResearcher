import { NoObjectGeneratedError } from 'ai'

interface Issue {
  path: PropertyKey[]
  message: string
}

/** Finds schema issues (from zod) somewhere in an error's chain of causes. */
function issuesOf(e: unknown): Issue[] | null {
  let cause: unknown = e
  for (let depth = 0; depth < 5 && cause; depth++) {
    const issues = (cause as { issues?: unknown }).issues
    if (Array.isArray(issues)) return issues as Issue[]
    cause = (cause as { cause?: unknown }).cause
  }
  return null
}

/**
 * A plain message for an answer that did not have the shape a job asked for, naming what was
 * wrong, such as `arguments.0.claim: expected string, received undefined`. Never quotes the
 * model's text, so nothing from the prompt ends up in a stored error. Null for other errors.
 */
export function describeModelError(e: unknown): string | null {
  if (!NoObjectGeneratedError.isInstance(e)) return null
  const advice = 'Try again, or give this agent a stronger model in Settings.'
  if (!e.text?.trim()) return `The model sent an empty answer. ${advice}`
  const issues = issuesOf(e.cause)
  if (issues && issues.length > 0) {
    const shown = issues
      .slice(0, 3)
      .map((i) => `${i.path.map(String).join('.') || 'the answer'}: ${i.message}`)
      .join('; ')
    const more = issues.length > 3 ? ` (and ${issues.length - 3} more)` : ''
    return `The model's answer did not have the expected shape: ${shown}${more}. ${advice}`
  }
  if (/could not parse/i.test(e.message)) {
    return `The model's answer was not valid JSON. ${advice}`
  }
  return `${e.message} ${advice}`
}

/**
 * Calls `fn` again when the model's answer had the wrong shape, up to `tries` times in all. Small
 * models do this now and then, and a second answer is usually fine. Other errors, and a cancelled
 * job, go straight through.
 */
export async function retryOnBadShape<T>(
  fn: () => Promise<T>,
  opts: { signal?: AbortSignal; tries?: number } = {},
): Promise<T> {
  const tries = opts.tries ?? 2
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      if (opts.signal?.aborted || !NoObjectGeneratedError.isInstance(e) || attempt >= tries) throw e
    }
  }
}

interface CallError {
  statusCode?: number
  message?: string
  responseHeaders?: Record<string, string>
  lastError?: unknown
  cause?: unknown
}

/** The rate-limit error in an error's chain (status 429 or a "rate limit" message), if any. */
function rateLimitOf(e: unknown): CallError | null {
  let current: unknown = e
  for (let depth = 0; depth < 5 && current; depth++) {
    const c = current as CallError
    if (c.statusCode === 429 || /rate limit|too many requests/i.test(c.message ?? '')) return c
    current = c.lastError ?? c.cause
  }
  return null
}

/**
 * Calls `fn` again after a rate limit, waiting as long as the server's Retry-After asks, or 15,
 * 30, then 60 seconds. Free tiers allow few requests a minute, and the model library's own quick
 * retries are over in seconds. Other errors, and a cancelled job, go straight through.
 */
export async function waitOnRateLimit<T>(
  fn: () => Promise<T>,
  opts: { signal?: AbortSignal; waits?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const waits = opts.waits ?? 3
  const sleep =
    opts.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms)
        opts.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(opts.signal?.reason)
          },
          { once: true },
        )
      }))
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      const limit = rateLimitOf(e)
      if (opts.signal?.aborted || !limit || attempt >= waits) throw e
      const asked = Number(limit.responseHeaders?.['retry-after']) * 1000
      const wait =
        Number.isFinite(asked) && asked > 0 ? Math.min(asked, 60_000) : 15_000 * 2 ** attempt
      await sleep(Math.min(wait, 60_000))
    }
  }
}
