import type { Approval, Job, ModuleId } from '@libre/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { featureCall, invoke } from './app'

export interface FeatureCallState<T> {
  /** The newest answer, also while it is loaded again. Undefined until there is one. */
  data: T | undefined
  error: string | null
  loading: boolean
  reload(): void
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Calls a query and keeps the answer up to date: it is called again when the module announces a
 * change (`ctx.dataChanged()`), when another project opens, and when `input` changes. With `topics`,
 * only changes to those topics count, and changes without a topic. `input` must be plain JSON data.
 */
export function useFeatureCall<T>(
  module: ModuleId,
  name: string,
  input?: unknown,
  opts: { topics?: string[] } = {},
): FeatureCallState<T> {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const start = useRef(() => {})
  // Compared as text, so a new object with the same content does not load again.
  const inputText = JSON.stringify(input)
  const topicText = JSON.stringify(opts.topics)

  useEffect(() => {
    let active = true
    let running = false
    let again = false
    const wanted = topicText === undefined ? null : (JSON.parse(topicText) as string[])

    async function load(): Promise<void> {
      // Many changes while a call is running need only one more call.
      if (running) {
        again = true
        return
      }
      running = true
      setLoading(true)
      do {
        again = false
        try {
          const result = await featureCall<T>(
            module,
            name,
            inputText === undefined ? undefined : JSON.parse(inputText),
          )
          if (!active) return
          setData(result)
          setError(null)
        } catch (e) {
          if (!active) return
          setError(messageOf(e))
        }
      } while (again)
      running = false
      setLoading(false)
    }

    start.current = () => void load()
    const stop = [
      window.libre.on('data:changed', (change) => {
        const { topic } = change
        if (change.module !== module) return
        if (wanted === null || topic === undefined || wanted.includes(topic)) void load()
      }),
      window.libre.on('project:changed', () => {
        // Another project's data must not stay on the screen.
        setData(undefined)
        void load()
      }),
    ]
    setData(undefined)
    void load()
    return () => {
      active = false
      for (const off of stop) off()
    }
  }, [module, name, inputText, topicText])

  const reload = useCallback(() => start.current(), [])
  return { data, error, loading, reload }
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item]
}

/** Loads a list and follows the events that change single items of it. */
function useLiveList<T extends { id: string }>(
  load: () => Promise<T[]>,
  follow: (onItem: (item: T) => void) => (() => void)[],
): T[] {
  const [items, setItems] = useState<T[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: both stay the same for one list
  useEffect(() => {
    let active = true
    let newest = 0
    const reload = () => {
      const mine = ++newest
      load().then(
        (list) => active && mine === newest && setItems(list),
        () => active && mine === newest && setItems([]),
      )
    }
    const stop = [
      ...follow((item) => setItems((list) => upsert(list, item))),
      window.libre.on('project:changed', ({ project }) => {
        newest++
        setItems([])
        if (project) reload()
      }),
    ]
    reload()
    return () => {
      active = false
      for (const off of stop) off()
    }
  }, [])
  return items
}

/** All jobs of the open project, oldest first. Empty while no project is open. */
export function useJobs(): Job[] {
  return useLiveList(
    () => invoke('jobs:list'),
    (onItem) => [window.libre.on('jobs:updated', onItem)],
  )
}

/** All approvals of the open project, also the answered ones. Empty while no project is open. */
export function useApprovals(): Approval[] {
  return useLiveList(
    () => invoke('approvals:list'),
    (onItem) => [
      window.libre.on('approvals:created', onItem),
      window.libre.on('approvals:updated', onItem),
    ],
  )
}

type ProgressItem = { message: string; data?: unknown }

/** The newest progress messages of each job since the app started, so a screen opened mid-job
 * still shows where the job is. Filled by `trackJobProgress`. */
const progressCache = new Map<string, ProgressItem[]>()
let tracking = false

/**
 * Starts keeping every job's newest progress messages. The app calls it once at startup; calling it
 * again does nothing. Without it, `useJobProgress` shows only messages sent after a screen opened.
 */
export function trackJobProgress(): void {
  if (tracking || typeof window === 'undefined' || !window.libre) return
  tracking = true
  // After a reload, start from what main kept, so screens show the current step at once.
  window.libre
    .invoke('jobs:progressLog')
    .then((log) => {
      for (const [jobId, events] of Object.entries(log)) {
        if (progressCache.has(jobId)) continue
        progressCache.set(
          jobId,
          events.map((e) => ({ message: e.message, data: e.data })),
        )
      }
    })
    .catch(() => {})
  window.libre.on('jobs:progress', (event) => {
    const list = progressCache.get(event.jobId) ?? []
    list.push({ message: event.message, data: event.data })
    if (list.length > 200) list.splice(0, list.length - 200)
    progressCache.set(event.jobId, list)
  })
}

/**
 * The progress messages of one job, oldest first: those kept since the app started (see
 * `trackJobProgress`), then each new one. Feature screens use it to show what a running job is
 * doing. Empty without a job id.
 */
export function useJobProgress(jobId: string | undefined): ProgressItem[] {
  const [events, setEvents] = useState<ProgressItem[]>(() =>
    jobId ? [...(progressCache.get(jobId) ?? [])] : [],
  )
  useEffect(() => {
    setEvents(jobId ? [...(progressCache.get(jobId) ?? [])] : [])
    if (!jobId) return
    return window.libre.on('jobs:progress', (event) => {
      if (event.jobId !== jobId) return
      setEvents((list) => [...list.slice(-199), { message: event.message, data: event.data }])
    })
  }, [jobId])
  return events
}
