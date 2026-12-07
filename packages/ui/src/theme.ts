import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'

const KEY = 'lr-theme'
const listeners = new Set<() => void>()
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

function read(): ThemeChoice {
  const saved = localStorage.getItem(KEY)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

let choice: ThemeChoice = 'system'

/** Sets the `.dark` class on <html> to match the choice and the system setting. */
function apply(): void {
  const dark = choice === 'dark' || (choice === 'system' && media().matches)
  document.documentElement.classList.toggle('dark', dark)
}

/** Call once before the first render, so the page never flashes the wrong theme. */
export function initTheme(): void {
  choice = read()
  apply()
  media().addEventListener('change', () => {
    apply()
    for (const l of listeners) l()
  })
}

export function setTheme(next: ThemeChoice): void {
  choice = next
  if (next === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, next)
  apply()
  for (const l of listeners) l()
}

/** The researcher's choice, and whether the window is dark now. */
export function useTheme(): { theme: ThemeChoice; dark: boolean; setTheme: typeof setTheme } {
  const theme = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => choice,
  )
  const dark = theme === 'dark' || (theme === 'system' && media().matches)
  return { theme, dark, setTheme }
}
