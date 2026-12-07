import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import {
  arrive,
  closeTab,
  type Intent,
  loadTabs,
  neighbour,
  noTabs,
  saveTabs,
  type TabsState,
} from './tabs'

/** The open tabs of the open project, kept in step with the router's address. */
export function useTabs(project: string | null) {
  const location = useLocation()
  const navigate = useNavigate()
  const here = location.pathname + location.search
  const [state, setState] = useState<TabsState>(noTabs)
  const [loadedFor, setLoadedFor] = useState<string | null | undefined>(undefined)
  const intent = useRef<Intent | null>(null)
  const hereRef = useRef(here)
  hereRef.current = here

  // A project brings its own saved tabs, plus the screen open now.
  useEffect(() => {
    const saved = loadTabs(project)
    const now = hereRef.current
    setState(now === '/' ? saved : arrive(saved, now, { kind: 'open' }))
    setLoadedFor(project)
  }, [project])

  useEffect(() => {
    if (here === '/') return
    const why = intent.current
    intent.current = null
    setState((s) => arrive(s, here, why))
  }, [here])

  useEffect(() => {
    if (loadedFor === project) saveTabs(project, state)
  }, [project, loadedFor, state])

  const go = useCallback(
    (path: string, why: Intent) => {
      if (path === hereRef.current) {
        setState((s) => arrive(s, path, why))
        return
      }
      intent.current = why
      navigate(path)
    },
    [navigate],
  )

  const open = useCallback(
    (path: string, newTab = false) => go(path, { kind: 'open', newTab }),
    [go],
  )

  const select = useCallback(
    (id: string) => {
      const tab = state.tabs.find((t) => t.id === id)
      if (tab) go(tab.path, { kind: 'select', id })
    },
    [state.tabs, go],
  )

  const close = useCallback(
    (id: string) => {
      const result = closeTab(state, id)
      setState(result.state)
      if (result.goTo) go(result.goTo.path, result.goTo.intent)
    },
    [state, go],
  )

  const step = useCallback(
    (by: number) => {
      const tab = neighbour(state, by)
      if (tab) select(tab.id)
    },
    [state, select],
  )

  /** The address of the tab that was active when the project was last open, if any. */
  const savedPath = state.tabs.find((t) => t.id === state.activeId)?.path ?? null

  return {
    tabs: state.tabs,
    activeId: state.activeId,
    ready: loadedFor === project,
    savedPath,
    open,
    select,
    close,
    step,
  }
}
