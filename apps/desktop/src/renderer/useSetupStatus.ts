import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { loadSetupStatus, type SetupStatus } from './setup'

/**
 * What the first run still needs. Loaded at the start and again on every change of screen, so
 * keys and projects added in Settings or Projects count as well.
 */
export function useSetupStatus(): {
  status: SetupStatus | null
  /** True once the first load finished, even if it failed. */
  loaded: boolean
  error: string | null
  refresh: () => Promise<void>
} {
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { pathname } = useLocation()

  const refresh = useCallback(async () => {
    try {
      setStatus(await loadSetupStatus())
      setError(null)
    } catch (e) {
      setError(`Checking the setup failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setLoaded(true)
    }
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: load again on every change of screen
  useEffect(() => {
    void refresh()
  }, [refresh, pathname])

  return { status, loaded, error, refresh }
}
