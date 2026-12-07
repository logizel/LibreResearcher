import { type ProgressData, ProgressDataSchema, SOURCE_LABELS } from '@libre/contracts'

/**
 * Reads `ProgressData` from a progress event's `data`, field by field. A job may send other
 * fields, or a field in the wrong shape (Python setup sends `total` in bytes with no `done`), and
 * one bad field must not hide the others. Anything that is not an object reads as no data.
 */
export function readProgressData(data: unknown): ProgressData {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return {}
  const raw = data as Record<string, unknown>
  const out: ProgressData = {}
  const shape = ProgressDataSchema.shape
  const source = shape.source.safeParse(raw.source)
  if (source.success && source.data !== undefined) out.source = source.data
  const paper = shape.paper.safeParse(raw.paper)
  if (paper.success && paper.data !== undefined && paper.data.title.trim() !== '') {
    out.paper = paper.data
  }
  const experiment = shape.experiment.safeParse(raw.experiment)
  if (experiment.success && experiment.data?.trim()) out.experiment = experiment.data
  const done = shape.done.safeParse(raw.done)
  const total = shape.total.safeParse(raw.total)
  // A count makes sense only as a pair, with no more done than there is in all.
  if (
    done.success &&
    total.success &&
    done.data !== undefined &&
    total.data !== undefined &&
    done.data <= total.data
  ) {
    out.done = done.data
    out.total = total.data
  }
  return out
}

export interface ProgressSummaryProps {
  /** The job's newest progress event, or nothing before the first one. */
  latest?: { message: string; data?: unknown }
}

/** What a running job works on now: its newest message, source, paper, experiment and count. */
export function ProgressSummary({ latest }: ProgressSummaryProps) {
  if (!latest) return null
  const data = readProgressData(latest.data)
  const details = [
    data.source && { label: 'Source', value: SOURCE_LABELS[data.source] },
    data.paper && { label: 'Paper', value: data.paper.title },
    data.experiment && { label: 'Experiment', value: data.experiment },
  ].filter((d): d is { label: string; value: string } => Boolean(d))
  const counted = data.done !== undefined && data.total !== undefined

  const percent = counted ? Math.round(((data.done ?? 0) / Math.max(data.total ?? 0, 1)) * 100) : 0

  return (
    <div className="flex flex-col gap-1.5 text-sm" role="status" aria-label="Progress now">
      <span className="text-foreground">{latest.message}</span>
      {details.length > 0 && (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {details.map((d) => (
            <div key={d.label} className="contents">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd className="m-0 min-w-0 truncate text-foreground">{d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {counted && (
        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={`${data.done} of ${data.total}`}
            aria-valuemin={0}
            aria-valuemax={data.total}
            aria-valuenow={data.done}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-foreground/70 transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {data.done} of {data.total}
          </span>
        </div>
      )}
    </div>
  )
}
