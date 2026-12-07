import { useCallback, useState } from 'react'

/** A true/false setting kept in localStorage, such as whether the sidebar is open. */
export function useStoredFlag(key: string, initial: boolean): [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(() => {
    const saved = localStorage.getItem(key)
    return saved === null ? initial : saved === '1'
  })
  const set = useCallback(
    (next: boolean) => {
      setValue(next)
      try {
        localStorage.setItem(key, next ? '1' : '0')
      } catch {
        // Not saved: it still works for this session.
      }
    },
    [key],
  )
  return [value, set]
}
