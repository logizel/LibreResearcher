import type { ReactNode } from 'react'
import { cn } from './cn'

// Any JSON value as something a person can read: objects as labelled fields, lists as bullets or
// small cards, ids and empty values left out. Used where an agent's proposal has no view of its own.

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** "inclusionCriteria" → "Inclusion criteria", "paper_id" → "Paper id". */
export function humanize(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const ID = /^(pap|pas|gap|job|apr|exp|sec|clm)_[0-9a-f-]{8,}$/i

function isEmpty(v: unknown): boolean {
  return (
    v === null ||
    v === undefined ||
    v === '' ||
    (Array.isArray(v) && v.length === 0) ||
    (isRecord(v) && Object.keys(v).length === 0)
  )
}

function scalar(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2)
  return String(v)
}

const MAX_ITEMS = 6

function Value({ value, depth }: { value: unknown; depth: number }): ReactNode {
  if (Array.isArray(value)) {
    const items = value.filter((v) => !isEmpty(v))
    const more = items.length - MAX_ITEMS
    if (items.every((v) => !isRecord(v) && !Array.isArray(v))) {
      return (
        <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
          {items.slice(0, MAX_ITEMS).map((v, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list shown once
            <li key={i} className="break-words">
              {scalar(v)}
            </li>
          ))}
          {more > 0 && <li className="list-none text-muted-foreground">and {more} more</li>}
        </ul>
      )
    }
    return (
      <div className="flex flex-col gap-1.5">
        {items.slice(0, MAX_ITEMS).map((v, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list shown once
            key={i}
            className="rounded-md border border-border bg-muted/30 px-2.5 py-1.5"
          >
            <Value value={v} depth={depth + 1} />
          </div>
        ))}
        {more > 0 && <span className="text-muted-foreground">and {more} more</span>}
      </div>
    )
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(
      ([, v]) => !isEmpty(v) && !(typeof v === 'string' && ID.test(v)),
    )
    if (depth > 3) return <span className="text-muted-foreground">{entries.length} fields</span>
    return (
      <dl className="m-0 flex flex-col gap-1.5">
        {entries.map(([k, v]) => (
          <div
            key={k}
            className={cn(isRecord(v) || Array.isArray(v) ? 'flex flex-col gap-0.5' : 'flex gap-2')}
          >
            <dt className="shrink-0 text-xs font-medium text-muted-foreground">{humanize(k)}</dt>
            <dd className="m-0 min-w-0 break-words">
              <Value value={v} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    )
  }
  return <span>{scalar(value)}</span>
}

/** A proposal in words. */
export function PayloadView({ value, className }: { value: unknown; className?: string }) {
  return (
    <div className={cn('text-sm leading-relaxed text-foreground', className)}>
      <Value value={value} depth={0} />
    </div>
  )
}
