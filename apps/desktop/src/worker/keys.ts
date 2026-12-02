/** Asks main for the keys of these providers. A missing or unreadable key is left out. */
export async function fetchKeys(
  providerIds: string[],
  opts: {
    request(providerId: string): Promise<string | null>
    warn(message: string): void
  },
): Promise<Map<string, string>> {
  const keys = new Map<string, string>()
  await Promise.all(
    [...new Set(providerIds)].map(async (id) => {
      try {
        const key = await opts.request(id)
        if (key !== null) keys.set(id, key)
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e)
        opts.warn(`Could not read the key for provider "${id}": ${reason}`)
      }
    }),
  )
  return keys
}
