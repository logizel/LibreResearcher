import { describe, expect, it, vi } from 'vitest'
import { createTickPump } from '../src/worker/pump'

/** A tick that only finishes when told to. */
function manualTicks() {
  const waiting: (() => void)[] = []
  let running = 0
  let maxRunning = 0
  let started = 0
  return {
    tick: () => {
      started++
      running++
      maxRunning = Math.max(maxRunning, running)
      return new Promise<void>((resolve) => {
        waiting.push(() => {
          running--
          resolve()
        })
      })
    },
    finish: async () => {
      waiting.shift()?.()
      await new Promise((r) => setTimeout(r, 0))
    },
    stats: () => ({ started, maxRunning }),
  }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

describe('tick pump', () => {
  it('calls tick again for a wake-up while a tick runs, without waiting for it', async () => {
    const ticks = manualTicks()
    const pump = createTickPump({ tick: ticks.tick, onError: () => {} })
    pump.wake()
    await settle()
    expect(ticks.stats()).toEqual({ started: 1, maxRunning: 1 })
    pump.wake()
    await settle()
    expect(ticks.stats()).toEqual({ started: 2, maxRunning: 2 })
    let idle = false
    const done = pump.idle().then(() => {
      idle = true
    })
    await ticks.finish()
    expect(idle).toBe(false)
    await ticks.finish()
    await done
    expect(ticks.stats().started).toBe(2)
  })

  it('reports the error of a promise returned to several calls only once', async () => {
    const onError = vi.fn()
    let fail = () => {}
    const shared = new Promise<void>((_resolve, reject) => {
      fail = () => reject(new Error('boom'))
    })
    const pump = createTickPump({ tick: () => shared, onError })
    pump.wake()
    await settle()
    pump.wake()
    await settle()
    fail()
    await pump.idle()
    expect(onError).toHaveBeenCalledOnce()
  })

  it('does not lose a wake-up that arrives in the same turn a tick ends', async () => {
    let started = 0
    const pump = createTickPump({
      tick: async () => {
        started++
      },
      onError: () => {},
    })
    pump.wake()
    const first = pump.idle()
    void first.then(() => pump.wake())
    await first
    await settle()
    expect(started).toBe(2)
  })

  it('waits until it is ready ahead of every tick', async () => {
    const order: string[] = []
    const ready = settle().then(() => void order.push('ready'))
    const pump = createTickPump({
      ready: () => ready,
      tick: async () => {
        order.push('tick')
      },
      onError: () => {},
    })
    pump.wake()
    await pump.idle()
    expect(order).toEqual(['ready', 'tick'])
  })

  it('starts waiting again when something newer to wait for appears meanwhile', async () => {
    const order: string[] = []
    const newer = settle().then(() => void order.push('newer'))
    let ready: Promise<void> = Promise.resolve().then(() => {
      order.push('older')
      ready = newer
    })
    const pump = createTickPump({
      ready: () => ready,
      tick: async () => {
        order.push('tick')
      },
      onError: () => {},
    })
    pump.wake()
    await pump.idle()
    expect(order).toEqual(['older', 'newer', 'tick'])
  })

  it('reports an error and keeps working', async () => {
    const onError = vi.fn()
    const tick = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined)
    const pump = createTickPump({ tick, onError })
    pump.wake()
    await pump.idle()
    expect(onError).toHaveBeenCalledOnce()
    pump.wake()
    await pump.idle()
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('does nothing after stop', async () => {
    const tick = vi.fn(async () => {})
    const pump = createTickPump({ tick, onError: () => {} })
    pump.stop()
    pump.wake()
    await pump.idle()
    expect(tick).not.toHaveBeenCalled()
  })
})
