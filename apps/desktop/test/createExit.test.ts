import { describe, expect, it, vi } from 'vitest'
import { createExit } from '../src/worker/createExit'

describe('createExit', () => {
  it('exits after closing', async () => {
    const order: string[] = []
    await createExit(
      async () => void order.push('closed'),
      () => order.push('exited'),
      () => {},
    )()
    expect(order).toEqual(['closed', 'exited'])
  })

  it('a second call waits for the same close instead of exiting at once', async () => {
    let finishClosing = () => {}
    const close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishClosing = resolve
        }),
    )
    const exitProcess = vi.fn()
    const exit = createExit(close, exitProcess, () => {})
    const both = Promise.all([exit(), exit()])
    await new Promise((r) => setTimeout(r, 5))
    expect(exitProcess).not.toHaveBeenCalled()
    finishClosing()
    await both
    expect(close).toHaveBeenCalledOnce()
    expect(exitProcess).toHaveBeenCalledOnce()
  })

  it('exits even when closing fails, and says why', async () => {
    const exitProcess = vi.fn()
    const log = vi.fn()
    await createExit(() => Promise.reject(new Error('disk gone')), exitProcess, log)()
    expect(exitProcess).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('disk gone'))
  })
})
