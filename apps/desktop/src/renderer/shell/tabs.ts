/**
 * The open tabs, as plain data and pure functions, so the rules are easy to test.
 *
 * The router's address is always the active tab's address. These rules decide what happens
 * to the tabs when the address changes:
 * - Opening (a sidebar link, the "+" menu): switch to the tab already at that address, or add
 *   a tab after the active one.
 * - Selecting a tab: make it active.
 * - Anything else (a link inside a screen, back, forward): switch to a tab already at that
 *   address, or else move the active tab to it, as a browser tab would.
 */

export interface Tab {
  id: string
  /** Path and query, such as "/literature/paper/12?page=3". */
  path: string
}

export interface TabsState {
  tabs: Tab[]
  activeId: string | null
}

export type Intent = { kind: 'open'; newTab?: boolean } | { kind: 'select'; id: string }

export const noTabs: TabsState = { tabs: [], activeId: null }

let counter = 0
/** A tab id. Unique enough within one window. */
export const newTabId = () => `t${Date.now().toString(36)}${(counter++).toString(36)}`

function add(state: TabsState, path: string): TabsState {
  const tab = { id: newTabId(), path }
  const at = state.tabs.findIndex((t) => t.id === state.activeId)
  const tabs = [...state.tabs]
  tabs.splice(at === -1 ? tabs.length : at + 1, 0, tab)
  return { tabs, activeId: tab.id }
}

/** The tabs after the address changed to `path`. */
export function arrive(state: TabsState, path: string, intent: Intent | null): TabsState {
  if (intent?.kind === 'select' && state.tabs.some((t) => t.id === intent.id)) {
    return {
      tabs: state.tabs.map((t) => (t.id === intent.id ? { ...t, path } : t)),
      activeId: intent.id,
    }
  }
  if (intent?.kind === 'open' && intent.newTab) return add(state, path)
  const existing = state.tabs.find((t) => t.path === path)
  if (existing) return { ...state, activeId: existing.id }
  if (intent?.kind !== 'open' && state.activeId !== null) {
    return {
      ...state,
      tabs: state.tabs.map((t) => (t.id === state.activeId ? { ...t, path } : t)),
    }
  }
  return add(state, path)
}

/** The tabs after closing one, and where to go if the active tab was closed. */
export function closeTab(
  state: TabsState,
  id: string,
): { state: TabsState; goTo: { path: string; intent: Intent } | null } {
  const index = state.tabs.findIndex((t) => t.id === id)
  if (index === -1) return { state, goTo: null }
  const tabs = state.tabs.filter((t) => t.id !== id)
  if (state.activeId !== id) return { state: { ...state, tabs }, goTo: null }
  const next = tabs[index] ?? tabs[index - 1]
  if (!next) {
    return {
      state: { tabs, activeId: null },
      goTo: { path: '/projects', intent: { kind: 'open' } },
    }
  }
  return {
    state: { tabs, activeId: next.id },
    goTo: { path: next.path, intent: { kind: 'select', id: next.id } },
  }
}

/** The tab `step` places after the active one, wrapping around. */
export function neighbour(state: TabsState, step: number): Tab | null {
  if (state.tabs.length === 0) return null
  const at = Math.max(
    0,
    state.tabs.findIndex((t) => t.id === state.activeId),
  )
  const n = state.tabs.length
  return state.tabs[(((at + step) % n) + n) % n] ?? null
}

const storageKey = (project: string | null) => `lr-tabs:${project ?? 'none'}`

/** The tabs saved for a project, or none. Bad saved data reads as none. */
export function loadTabs(project: string | null): TabsState {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(project)) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return noTabs
    const { tabs, activeId } = raw as { tabs?: unknown; activeId?: unknown }
    if (!Array.isArray(tabs)) return noTabs
    const clean = tabs.filter(
      (t): t is Tab =>
        typeof t?.id === 'string' && typeof t?.path === 'string' && t.path.startsWith('/'),
    )
    const active = clean.find((t) => t.id === activeId) ?? clean[0]
    return { tabs: clean, activeId: active?.id ?? null }
  } catch {
    return noTabs
  }
}

export function saveTabs(project: string | null, state: TabsState): void {
  try {
    localStorage.setItem(storageKey(project), JSON.stringify(state))
  } catch {
    // Storage full or blocked: tabs are a convenience, so carry on without saving.
  }
}
