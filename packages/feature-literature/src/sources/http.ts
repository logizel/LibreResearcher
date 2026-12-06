import type { SourceId } from '@libre/contracts'
import type { SourceHttp } from './types'

const DEFAULT_TTL_MS = 10 * 60_000
const RETRY_WAIT_MS = 1000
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
    if (res.status === 429 || res.status === 503) {
      await sleep(RETRY_WAIT_MS)
      lastAt.set(source, now())
      res = await doFetch(url, { headers: o?.headers, signal })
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
      return fetchWith<T>(source, url, o, (res) => res.json() as Promise<T>)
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
