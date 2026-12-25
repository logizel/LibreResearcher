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
 * True when the provider itself refused the model's answer as bad JSON, as Groq does with a 400
 * "Failed to validate JSON" (`json_validate_failed`). It is the same failure as a wrong shape,
 * found on the server instead of here.
 */
export function isProviderShapeError(e: unknown): boolean {
  let current: unknown = e
  for (let depth = 0; depth < 5 && current; depth++) {
    const c = current as { statusCode?: number; message?: string; responseBody?: string }
    const text = `${c.message ?? ''} ${c.responseBody ?? ''}`
    if (/failed to validate json|json_validate_failed/i.test(text)) return true
    current =
      (c as { lastError?: unknown; cause?: unknown }).lastError ?? (c as { cause?: unknown }).cause
  }
  return false
}

/** A provider's "request too large" (a token-per-minute or context limit), anywhere in the chain. */
function tooLarge(e: unknown): boolean {
  let current: unknown = e
  for (let depth = 0; depth < 5 && current; depth++) {
    const c = current as { message?: string; lastError?: unknown; cause?: unknown }
    if (
      /request too large|reduce max_tokens|context length|maximum context/i.test(c.message ?? '')
    ) {
      return true
    }
    current = c.lastError ?? c.cause
  }
  return false
}

/** The fields an answer had instead. Only plain names: anything else could be text of the answer. */
function fieldsOf(text: string): string {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return ''
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ''
  const names = Object.keys(value)
  if (names.length === 0) return ' It was an empty object.'
  const plain = names.filter((n) => /^\w{1,30}$/.test(n)).slice(0, 5)
  const rest = names.length - plain.length
  return ` It had only: ${[...plain, ...(rest > 0 ? [`and ${rest} more`] : [])].join(', ')}.`
}

/**
 * A plain message for an answer that did not have the shape a job asked for, naming what was
 * wrong, such as `arguments.0.claim: expected string, received undefined`. Never quotes the
 * model's text, so nothing from the prompt ends up in a stored error. Null for other errors.
 */
export function describeModelError(e: unknown): string | null {
  const advice = 'Try again, or give this agent a stronger model in Settings.'
  if (isProviderShapeError(e)) {
    return `The model's answer was not valid JSON, so the provider refused it. ${advice}`
  }
  if (tooLarge(e)) {
    return 'The request was larger than this model allows on your plan, such as a limit of tokens a minute. Give this agent a model with higher limits in Settings.'
  }
  const limit = rateLimitOf(e)
  if (limit) return describeRateLimit(limit.message ?? '')
  if (!NoObjectGeneratedError.isInstance(e)) return null
  if (!e.text?.trim()) return `The model sent an empty answer. ${advice}`
  const issues = issuesOf(e.cause)
  if (issues && issues.length > 0) {
    const shown = issues
      .slice(0, 3)
      .map((i) => `${i.path.map(String).join('.') || 'the answer'}: ${i.message}`)
      .join('; ')
    const more = issues.length > 3 ? ` (and ${issues.length - 3} more)` : ''
    return `The model's answer did not have the expected shape: ${shown}${more}.${fieldsOf(e.text)} ${advice}`
  }
  if (/could not parse/i.test(e.message)) {
    return `The model's answer was not valid JSON. ${advice}`
  }
  return `${e.message} ${advice}`
}

/**
 * Calls `fn` again when the model's answer had the wrong shape, up to `tries` times in all, also
 * when the provider refused it as bad JSON. Small models do this now and then, and a second answer
 * is usually fine. Other errors, and a cancelled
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
      const badShape = NoObjectGeneratedError.isInstance(e) || isProviderShapeError(e)
      if (opts.signal?.aborted || !badShape || attempt >= tries) throw e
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

/**
 * A rate limit in plain words: which limit, and when it resets if the provider said so. The
 * provider's own text is left out, since it names the account ("organization org_...").
 */
function describeRateLimit(message: string): string {
  const daily = /per day|\bTPD\b|\bRPD\b|daily/i.test(message)
  const when = /try again in ((?:\d+h)?(?:\d+m)?(?:\d+(?:\.\d+)?s)?)/i
    .exec(message)?.[1]
    ?.replace(/\.\d+s$/, 's')
  const wait = when ? ` It resets in ${when}.` : ''
  return daily
    ? `The provider's daily limit for this model is used up.${wait} Try again then, or give this agent another model in Settings.`
    : `The provider's rate limit for this model was reached.${wait} Try again, or give this agent a model with higher limits in Settings.`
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
