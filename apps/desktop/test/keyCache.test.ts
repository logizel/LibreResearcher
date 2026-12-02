import { describe, expect, it, vi } from 'vitest'
import { createKeyCache } from '../src/worker/keyCache'

describe('key cache', () => {
  it('prefetches the requested providers and answers synchronously', async () => {
    const request = vi.fn(async (id: string) => (id === 'oa' ? 'k1' : null))
    const cache = createKeyCache({ request, warn: () => {} })
    expect(cache.get('oa')).toBeNull()
    await cache.refresh(['oa', 'an', 'oa'])
    expect(cache.get('oa')).toBe('k1')
    expect(cache.get('an')).toBeNull()
    expect(request.mock.calls.map(([id]) => id)).toEqual(['oa', 'an'])
  })

  it('a refresh replaces old keys and forgets providers no longer needed', async () => {
    let key = 'old'
    const cache = createKeyCache({ request: async () => key, warn: () => {} })
    await cache.refresh(['oa', 'an'])
    key = 'new'
    await cache.refresh(['oa'])
    expect(cache.get('oa')).toBe('new')
    expect(cache.get('an')).toBeNull()
  })

  it('an older, slower refresh never overwrites a newer one', async () => {
    const answers: ((k: string) => void)[] = []
    const cache = createKeyCache({
      request: () => new Promise<string>((resolve) => answers.push(resolve)),
      warn: () => {},
    })
    const older = cache.refresh(['oa'])
    const newer = cache.refresh(['oa'])
    answers[1]?.('new')
    await newer
    answers[0]?.('old')
    await older
    expect(cache.get('oa')).toBe('new')
  })

  it('a key that cannot be read counts as missing, and is named without key material', async () => {
    const warn = vi.fn()
    const cache = createKeyCache({
      request: async () => {
        throw new Error('decrypt failed')
      },
      warn,
    })
    await cache.refresh(['oa'])
    expect(cache.get('oa')).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"oa"'))
  })
})
