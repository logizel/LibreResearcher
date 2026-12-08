import type { Project } from '@libre/contracts'
import { invoke } from '@libre/ui'
import { useCallback, useEffect, useReducer, useState } from 'react'
import { emptyWorkspace, reduceWorkspace, type Workspace } from './store'

/** Loads the open project and keeps it up to date from main's events. */
export function useWorkspace(): {
  workspace: Workspace
  reload: () => Promise<void>
  /** True once the open project was asked for the first time, even if that failed. */
  loaded: boolean
} {
  const [workspace, dispatch] = useReducer(reduceWorkspace, emptyWorkspace)
  const [loaded, setLoaded] = useState(false)

  const show = useCallback(async (project: Project | null, reason?: string) => {
    dispatch({ type: 'opened', project, ...(reason === undefined ? {} : { reason }) })
    if (!project) return
    // Each list is applied as soon as it arrives, so it cannot overwrite a later event.
    await Promise.all([
      invoke('jobs:list').then((jobs) => dispatch({ type: 'jobs', jobs })),
      invoke('approvals:list').then((approvals) => dispatch({ type: 'approvals', approvals })),
      // After a reload, show what running jobs were doing instead of waiting for their next step.
      invoke('jobs:progressLog').then(
        (log) => {
          for (const events of Object.values(log)) {
            for (const event of events) dispatch({ type: 'progress', event })
          }
        },
        () => {},
      ),
    ])
  }, [])

  const reload = useCallback(async () => {
    try {
      await show(await invoke('project:current'))
    } finally {
      setLoaded(true)
    }
  }, [show])

  useEffect(() => {
    const stop = [
      window.libre.on('project:changed', ({ project, reason }) => {
        show(project, reason).catch((e: unknown) => console.error(e))
      }),
      window.libre.on('jobs:updated', (job) => dispatch({ type: 'job', job })),
      window.libre.on('jobs:progress', (event) => dispatch({ type: 'progress', event })),
      window.libre.on('approvals:created', (approval) => dispatch({ type: 'approval', approval })),
      window.libre.on('approvals:updated', (approval) => dispatch({ type: 'approval', approval })),
    ]
    reload().catch((e: unknown) => console.error(e))
    return () => {
      for (const off of stop) off()
    }
  }, [reload, show])

  return { workspace, reload, loaded }
}
