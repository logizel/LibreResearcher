import { useState } from 'react'

/** Runs an action for a button and keeps the message of its last error. */
export function useAction() {
  const [error, setError] = useState<string | null>(null)
  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return { error, run }
}
