import type { IpcEvents } from '@libre/contracts'

type ProgressEvent = IpcEvents['jobs:progress']

/**
 * Keeps the newest progress messages of each job of the open project, so a window that loads again
 * (a reload, or a second window) can show what running jobs are doing without waiting for the next
 * message. Messages are already scrubbed of keys by the job runner.
 */
export function createProgressLog(limit = 100) {
  let log = new Map<string, ProgressEvent[]>()
  return {
    /** Call with every event sent to the window. */
    record<K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]): void {
      if (channel === 'project:changed') {
        log = new Map()
        return
      }
      if (channel !== 'jobs:progress') return
      const event = payload as ProgressEvent
      const list = log.get(event.jobId) ?? []
      // A streaming answer repeats one message with growing text: keep only its newest version.
      const last = list[list.length - 1]
      if (last && last.message === event.message && event.data !== undefined) list.pop()
      list.push(event)
      if (list.length > limit) list.splice(0, list.length - limit)
      log.set(event.jobId, list)
    },
    all(): Record<string, ProgressEvent[]> {
      return Object.fromEntries([...log].map(([id, list]) => [id, [...list]]))
    },
  }
}
