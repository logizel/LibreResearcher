import { useState } from 'react'

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Runs a button's action once at a time, and keeps its error to show. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
