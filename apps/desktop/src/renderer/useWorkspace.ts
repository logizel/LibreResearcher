import { useCallback, useEffect, useReducer } from 'react'
import { emptyWorkspace, reduceWorkspace, type Workspace } from './store'

/** Loads the open project and keeps it up to date from main's events. */
export function useWorkspace(): { workspace: Workspace; reload: () => Promise<void> } {
  const [workspace, dispatch] = useReducer(reduceWorkspace, emptyWorkspace)

  const reload = useCallback(async () => {
    const project = await window.libre.invoke('project:current')
    dispatch({ type: 'opened', project })
    if (!project) return
    // Each list is applied as soon as it arrives, so it cannot overwrite a later event.
    await Promise.all([
      window.libre.invoke('jobs:list').then((jobs) => dispatch({ type: 'jobs', jobs })),
      window.libre
        .invoke('approvals:list')
        .then((approvals) => dispatch({ type: 'approvals', approvals })),
    ])
  }, [])

  useEffect(() => {
    const stop = [
      window.libre.on('jobs:updated', (job) => dispatch({ type: 'job', job })),
      window.libre.on('jobs:progress', (event) => dispatch({ type: 'progress', event })),
      window.libre.on('approvals:created', (approval) => dispatch({ type: 'approval', approval })),
      window.libre.on('approvals:updated', (approval) => dispatch({ type: 'approval', approval })),
    ]
    reload().catch((e: unknown) => console.error(e))
    return () => {
      for (const off of stop) off()
    }
  }, [reload])

  return { workspace, reload }
}
