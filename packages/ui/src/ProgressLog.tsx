import type { IpcEvents } from '@libre/contracts'

export type ProgressEvent = IpcEvents['jobs:progress']

export interface ProgressLogProps {
  events: Array<{ jobId: string; message: string; data?: unknown }>
}

/** A live log of job progress messages. */
export function ProgressLog({ events }: ProgressLogProps) {
  if (events.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-text-muted">
        No progress yet.
      </div>
    )
  }
  return (
    <ol className="flex flex-col gap-1.5 max-h-64 overflow-y-auto pr-2 list-disc pl-4">
      {events.map((e, i) => (
        // Progress events are append-only and have no id.
        // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
        <li key={i} className="flex items-start gap-2 text-sm font-mono text-text-muted">
          <span className="w-1 h-1 rounded-full bg-border mt-1.5 flex-shrink-0" />
          <span>{e.message}</span>
        </li>
      ))}
    </ol>
  )
}
