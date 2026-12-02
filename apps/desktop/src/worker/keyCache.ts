export interface KeyCache {
  get(providerId: string): string | null
  /** Asks main for these keys and replaces everything held so far. */
  refresh(providerIds: string[]): Promise<void>
}

/** Holds keys in memory only, so the model registry can read them without waiting. */
export function createKeyCache(opts: {
  request(providerId: string): Promise<string | null>
  warn(message: string): void
}): KeyCache {
  let keys = new Map<string, string>()
  let latest = 0

  return {
    get: (providerId) => keys.get(providerId) ?? null,
    async refresh(providerIds) {
      const mine = ++latest
      const fresh = new Map<string, string>()
      await Promise.all(
        [...new Set(providerIds)].map(async (id) => {
          try {
            const key = await opts.request(id)
            if (key !== null) fresh.set(id, key)
          } catch (e) {
            const reason = e instanceof Error ? e.message : String(e)
            opts.warn(`Could not read the key for provider "${id}": ${reason}`)
          }
        }),
      )
      // A newer refresh started meanwhile; its answer is the right one.
      if (mine === latest) keys = fresh
    },
  }
}
