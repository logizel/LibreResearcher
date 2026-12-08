import { useEffect, useRef } from 'react'

export interface ShortcutActions {
  toggleSidebar: () => void
  togglePanel: () => void
  stepTab: (by: number) => void
  goToTab: (index: number) => void
  /** Ctrl/Cmd+K. */
  openPalette?: () => void
}

/** True on a Mac, where shortcuts use Cmd instead of Ctrl. */
export const isMac = /Mac/.test(navigator.platform)
export const mod = isMac ? '⌘' : 'Ctrl+'

/**
 * The window's keyboard shortcuts, as in Orca: Ctrl/Cmd+B for the sidebar, Ctrl/Cmd+J for the
 * panel, Ctrl/Cmd+K for the command search, Ctrl+Tab and Ctrl+Shift+Tab between tabs, and
 * Ctrl/Cmd+1…9 to a tab. Ctrl+W is left
 * alone: the window menu uses it to close the window.
 */
export function useShortcuts(actions: ShortcutActions): void {
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = latest.current
      const command = isMac ? e.metaKey : e.ctrlKey
      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault()
        a.stepTab(e.shiftKey ? -1 : 1)
        return
      }
      if (!command || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'b') {
        e.preventDefault()
        a.toggleSidebar()
      } else if (key === 'j') {
        e.preventDefault()
        a.togglePanel()
      } else if (key === 'k' && a.openPalette) {
        e.preventDefault()
        a.openPalette()
      } else if (/^[1-9]$/.test(key)) {
        e.preventDefault()
        a.goToTab(Number(key) - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
