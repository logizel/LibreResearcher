import type { IpcEvents } from '@libre/contracts'

export type ProgressEvent = IpcEvents['jobs:progress']

/** The progress messages of a job, oldest first. */
export function ProgressLog({ events }: { events: ProgressEvent[] }) {
  if (events.length === 0) return <p className="lr-progress-empty">No progress yet.</p>
  return (
    <ol className="lr-progress" aria-live="polite">
      {events.map((e, i) => (
        // Events have no id and the list only grows, so the position is the identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
        <li key={i}>{e.message}</li>
      ))}
    </ol>
  )
}
