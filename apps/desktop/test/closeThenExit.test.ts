import { describe, expect, it, vi } from 'vitest'
import { closeThenExit } from '../src/worker/closeThenExit'

describe('closeThenExit', () => {
  it('exits after closing', async () => {
    const order: string[] = []
    await closeThenExit(
      async () => void order.push('closed'),
      () => order.push('exited'),
      () => {},
    )
    expect(order).toEqual(['closed', 'exited'])
  })

  it('exits even when closing fails, and says why', async () => {
    const exit = vi.fn()
    const log = vi.fn()
    await closeThenExit(() => Promise.reject(new Error('disk gone')), exit, log)
    expect(exit).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('disk gone'))
  })
})
