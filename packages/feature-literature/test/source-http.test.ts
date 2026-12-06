import { describe, expect, it, vi } from 'vitest'
import { createSourceHttp } from '../src/sources/http'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('source http', () => {
  it('caches the same URL for the TTL', async () => {
    const fetch = vi.fn(async () => json({ ok: 1 }))
    let now = 0
    const http = createSourceHttp({ fetch, now: () => now, sleep: async () => {} })
    expect(await http.get('openalex', 'https://x/1')).toEqual({ ok: 1 })
    now = 1000
    expect(await http.get('openalex', 'https://x/1')).toEqual({ ok: 1 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('waits between requests to one source and not between sources', async () => {
    const waits: number[] = []
    const fetch = vi.fn(async () => json({}))
    const http = createSourceHttp({
      fetch,
      now: () => 0,
      sleep: async (ms) => void waits.push(ms),
      rateLimits: { openalex: 100, arxiv: 3000 },
    })
    await http.get('openalex', 'https://x/a')
    await http.get('openalex', 'https://x/b')
    await http.get('arxiv', 'https://x/c')
    expect(waits).toContain(100)
    expect(waits).not.toContain(3000)
  })

  it('retries once after a 429 and then succeeds', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({}, 429))
      .mockResolvedValueOnce(json({ ok: true }))
    const http = createSourceHttp({ fetch, sleep: async () => {} })
    expect(await http.get('crossref', 'https://x/retry')).toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('returns text for XML sources', async () => {
    const fetch = vi.fn(async () => new Response('<feed/>', { status: 200 }))
    const http = createSourceHttp({ fetch, sleep: async () => {} })
    expect(await http.getText('arxiv', 'https://x/feed')).toBe('<feed/>')
  })

  it('throws a message with the source and status, without the URL', async () => {
    const http = createSourceHttp({
      fetch: async () => json({}, 500),
      sleep: async () => {},
    })
    await expect(http.get('pubmed', 'https://x/secret?key=abc')).rejects.toThrow(
      'pubmed answered HTTP 500',
    )
    await expect(http.get('pubmed', 'https://x/secret?key=abc')).rejects.not.toThrow('abc')
  })
})
