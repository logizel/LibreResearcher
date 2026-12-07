import type { IpcEvents } from '@libre/contracts'

export type ProgressEvent = IpcEvents['jobs:progress']

export interface ProgressLogProps {
  events: Array<{ jobId: string; message: string; data?: unknown }>
}

/** A live log of job progress messages. */
export function ProgressLog({ events }: ProgressLogProps) {
  if (events.length === 0) {
    return <p className="m-0 py-3 text-sm text-muted-foreground">No progress yet.</p>
  }
  return (
    <ol className="m-0 flex max-h-64 list-none flex-col overflow-y-auto rounded-lg border border-border bg-muted/60 p-0 py-1.5 [counter-reset:line] font-mono text-xs leading-5">
      {events.map((e, i) => (
        // Progress events are append-only and have no id.
        // The line number is a CSS counter, so it is not part of the item's text.
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
          key={i}
          className="flex gap-2.5 px-3 text-muted-foreground [counter-increment:line] before:w-6 before:shrink-0 before:select-none before:text-right before:tabular-nums before:opacity-50 before:content-[counter(line)]"
        >
          <span className="min-w-0 whitespace-pre-wrap break-words text-foreground/85">
            {e.message}
          </span>
        </li>
      ))}
    </ol>
  )
}
