import { describe, expect, it, vi } from 'vitest'
import { fetchKeys } from '../src/worker/keys'

describe('fetchKeys', () => {
  it('asks once per provider and leaves out missing keys', async () => {
    const request = vi.fn(async (id: string) => (id === 'oa' ? 'k1' : null))
    const keys = await fetchKeys(['oa', 'an', 'oa'], { request, warn: () => {} })
    expect([...keys]).toEqual([['oa', 'k1']])
    expect(request.mock.calls.map(([id]) => id)).toEqual(['oa', 'an'])
  })

  it('a key that cannot be read counts as missing, and is named without key material', async () => {
    const warn = vi.fn()
    const request = async () => {
      throw new Error('decrypt failed')
    }
    expect([...(await fetchKeys(['oa'], { request, warn }))]).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"oa"'))
  })
})
