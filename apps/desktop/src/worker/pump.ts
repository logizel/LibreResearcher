export interface TickPump {
  /** Asks for a tick. Never lost: if one is running, another follows it. */
  wake(): void
  /** Resolves when no tick is running and none is asked for. */
  idle(): Promise<void>
  stop(): void
}

/** Runs ticks one at a time. `before` finishes ahead of every tick. */
export function createTickPump(opts: {
  tick(): Promise<void>
  before?(): Promise<void>
  onError(e: unknown): void
}): TickPump {
  let wanted = false
  let stopped = false
  let running: Promise<void> | null = null

  async function run(): Promise<void> {
    while (wanted && !stopped) {
      wanted = false
      try {
        await opts.before?.()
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
