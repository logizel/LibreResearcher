export interface TickPump {
  /** Asks for a tick. Never lost: if one is running, another follows it. */
  wake(): void
  /** Resolves when no tick is running and none is asked for. */
  idle(): Promise<void>
  stop(): void
}

/** Runs ticks one at a time, each only once `ready` has settled. */
export function createTickPump(opts: {
  tick(): Promise<void>
  /** What must settle before a tick. It may be replaced by something newer at any time. */
  ready?(): Promise<void>
  onError(e: unknown): void
}): TickPump {
  let wanted = false
  let stopped = false
  let running: Promise<void> | null = null

  /** Returns only when nothing newer appeared while waiting. */
  async function untilReady(): Promise<void> {
    let waitedFor: Promise<void> | undefined
    while (waitedFor !== opts.ready?.()) {
      waitedFor = opts.ready?.()
      await waitedFor
    }
  }

  async function run(): Promise<void> {
    while (wanted && !stopped) {
      wanted = false
      try {
        await untilReady()
        if (!stopped) await opts.tick()
      } catch (e) {
        if (!stopped) opts.onError(e)
      }
    }
    // No await since the last `wanted` check, so a wake-up cannot slip in between.
    running = null
  }

  return {
    wake() {
      if (stopped) return
      wanted = true
      running ??= run()
    },
    async idle() {
      while (running) await running
    },
    stop() {
      stopped = true
    },
  }
}
