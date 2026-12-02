/** Asks main for these keys. A missing or unreadable key is left out. */
export async function fetchKeys<Id extends string>(
  ids: readonly Id[],
  opts: {
    request(id: Id): Promise<string | null>
    warn(message: string): void
  },
): Promise<Map<Id, string>> {
  const keys = new Map<Id, string>()
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      try {
        const key = await opts.request(id)
        if (key !== null) keys.set(id, key)
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e)
        opts.warn(`Could not read the key for "${id}": ${reason}`)
      }
    }),
  )
  return keys
}
