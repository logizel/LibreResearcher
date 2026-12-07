import type { SourceId } from '@libre/contracts'
import type { SourceHttp } from './types'

const DEFAULT_TTL_MS = 10 * 60_000
const RETRY_WAIT_MS = 1000
/** A busy source says how long to wait; longer than this, and the search goes on without it. */
const MAX_RETRY_WAIT_MS = 10_000
const RETRIES = 2
const TIMEOUT_MS = 30_000

/** Minimum milliseconds between two requests to the same source. */
const DEFAULT_RATE_LIMITS: Record<SourceId, number> = {
  openalex: 100,
  semanticscholar: 1000,
  arxiv: 3000,
  crossref: 50,
  pubmed: 350,
  unpaywall: 100,
  core: 1000,
  dblp: 1000,
}

export interface SourceHttpOptions {
  fetch?: typeof globalThis.fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  cacheTtlMs?: number
  rateLimits?: Partial<Record<SourceId, number>>
}

interface CacheEntry {
  expires: number
  value: unknown
}

/**
 * A small JSON client for the source APIs. It waits between calls to the same source, caches a
 * successful answer for ten minutes by default, retries once after 429/503, and never puts the URL
 * (which may carry a key) into an error.
 */
export function createSourceHttp(opts: SourceHttpOptions = {}): SourceHttp {
  const doFetch = opts.fetch ?? globalThis.fetch
  const now = opts.now ?? Date.now
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const limits = { ...DEFAULT_RATE_LIMITS, ...opts.rateLimits }
  const ttlMs = opts.cacheTtlMs ?? DEFAULT_TTL_MS
  const lastAt = new Map<SourceId, number>()
  const cache = new Map<string, CacheEntry>()

  async function request<T>(
    source: SourceId,
    url: string,
    o: { headers?: Record<string, string>; ttlMs?: number; signal?: AbortSignal } | undefined,
    signal: AbortSignal,
    parse: (res: Response) => Promise<T>,
  ): Promise<T> {
    const last = lastAt.get(source)
    if (last !== undefined) {
      const wait = last + limits[source] - now()
      if (wait > 0) await sleep(wait)
    }
    lastAt.set(source, now())

    let res = await doFetch(url, { headers: o?.headers, signal })
    for (let retry = 0; retry < RETRIES && (res.status === 429 || res.status === 503); retry++) {
      // Retry-After in seconds, when the source sends it; otherwise a little longer each time.
      const asked = Number(res.headers.get('retry-after')) * 1000
      const wait = Number.isFinite(asked) && asked > 0 ? asked : RETRY_WAIT_MS * 3 ** retry
      if (wait > MAX_RETRY_WAIT_MS) break
      await sleep(wait)
      lastAt.set(source, now())
      res = await doFetch(url, { headers: o?.headers, signal })
    }
    if (res.status === 429) {
      throw new Error(`${source} is limiting requests right now (HTTP 429). Try again later.`)
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `${source} refused the request (HTTP ${res.status}). Check its key in Settings, under Scholarly sources.`,
      )
    }
    if (!res.ok) throw new Error(`${source} answered HTTP ${res.status}`)

    const value = await parse(res)
    cache.set(`${source}\n${url}`, { expires: now() + (o?.ttlMs ?? ttlMs), value })
    return value
  }

  async function fetchWith<T>(
    source: SourceId,
    url: string,
    o: { headers?: Record<string, string>; ttlMs?: number; signal?: AbortSignal } | undefined,
    parse: (res: Response) => Promise<T>,
  ): Promise<T> {
    const key = `${source}\n${url}`
    const hit = cache.get(key)
    if (hit && hit.expires > now()) return hit.value as T
    if (hit) cache.delete(key)

    const signal = o?.signal
      ? AbortSignal.any([o.signal, AbortSignal.timeout(TIMEOUT_MS)])
      : AbortSignal.timeout(TIMEOUT_MS)
    return request<T>(source, url, o, signal, parse)
  }

  return {
    get<T>(
      source: SourceId,
      url: string,
      o?: { headers?: Record<string, string>; ttlMs?: number; signal?: AbortSignal },
    ): Promise<T> {
      return fetchWith<T>(source, url, o, async (res) => {
        const text = await res.text()
        try {
          return JSON.parse(text) as T
        } catch {
          // dblp, for one, sometimes answers with a bot check page instead of data.
          throw new Error(
            /^\s*</.test(text)
              ? `${source} sent a web page instead of search results; it may be blocking automated searches`
              : `${source} sent an answer that is not valid JSON`,
          )
        }
      })
    },
    getText(
      source: SourceId,
      url: string,
      o?: { headers?: Record<string, string>; ttlMs?: number; signal?: AbortSignal },
    ): Promise<string> {
      return fetchWith(source, url, o, (res) => res.text())
    },
  }
}
