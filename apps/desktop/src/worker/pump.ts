export interface TickPump {
  /** Asks for a tick. Never lost: it calls `tick` again, once ready, even while a tick runs. */
  wake(): void
  /** Resolves when no tick is running and none is asked for. */
  idle(): Promise<void>
  stop(): void
}

/**
 * Calls `tick` each time it is woken, but only once `ready` has settled. It does not wait for a
 * running tick to end: the job runner's `tick` runs for as long as jobs run, and a call while it
 * runs is how new jobs start at once. So `tick` must accept a call while an earlier one runs.
 */
export function createTickPump(opts: {
  tick(): Promise<void>
  /** What must settle before a tick. It may be replaced by something newer at any time. */
  ready?(): Promise<void>
  onError(e: unknown): void
}): TickPump {
  let wanted = false
  let stopped = false
  /** The loop that waits for `ready`, while it runs. */
  let waiting: Promise<void> | null = null
  /** Ticks that have not ended. The runner returns the same promise for overlapping calls. */
  const ticks = new Set<Promise<void>>()

  /** Returns only when nothing newer appeared while waiting. */
  async function untilReady(): Promise<void> {
    let waitedFor: Promise<void> | undefined
    while (waitedFor !== opts.ready?.()) {
      waitedFor = opts.ready?.()
      await waitedFor
    }
  }

  function startTick(): void {
    const tick = opts.tick()
    // The same promise again: it is already followed, and its error must be reported only once.
    if (ticks.has(tick)) return
    ticks.add(tick)
    tick
      .catch((e: unknown) => {
        if (!stopped) opts.onError(e)
      })
      .finally(() => ticks.delete(tick))
  }

  async function run(): Promise<void> {
    while (wanted && !stopped) {
      wanted = false
      try {
        await untilReady()
        if (!stopped) startTick()
      } catch (e) {
        if (!stopped) opts.onError(e)
      }
    }
    // No await since the last `wanted` check, so a wake-up cannot slip in between.
    waiting = null
  }

  return {
    wake() {
      if (stopped) return
      wanted = true
      waiting ??= run()
    },
    async idle() {
      for (;;) {
        if (waiting) await waiting
        else if (ticks.size > 0) await Promise.allSettled(ticks)
        else return
      }
    },
    stop() {
      stopped = true
    },
  }
}
