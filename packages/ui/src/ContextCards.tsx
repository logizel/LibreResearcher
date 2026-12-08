import { AlignLeft, ArrowUpRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'

// The passages an answer rests on, as cards that come in one after another. Adapted from Beautiful
// UI's Context Cards (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md).

export interface ContextChunk {
  id: string
  /** The passage's number in the answer, such as 1 for "[1]". */
  n?: number
  /** What the chunk is, such as the paper title. */
  title: string
  /** A short fact on the right, such as "Page 4". */
  meta?: string
  /** The passage text. Long text is clamped to four lines. */
  body: string
  /** The chip under the text, such as "Smith 2023". */
  source?: string
  /** The badge in the chip, such as "PDF". */
  badge?: string
  onOpen?: () => void
}

export function ContextCards({
  chunks,
  header = 'Sources',
  className,
  columns = 1,
}: {
  chunks: ContextChunk[]
  header?: ReactNode
  className?: string
  /** 2 lays the cards out in two columns on wide screens. */
  columns?: 1 | 2
}) {
  if (chunks.length === 0) return null
  return (
    <section aria-label="Sources" className={cn('flex w-full flex-col gap-2', className)}>
      <div className="flex animate-lr-fade-in items-center gap-2 px-0.5">
        <span className="text-xs font-semibold text-foreground">{header}</span>
        <span className="inline-flex h-5 items-center rounded-md bg-muted px-1.5 text-2xs font-medium tabular-nums text-muted-foreground ring-1 ring-inset ring-border">
          {chunks.length}
        </span>
      </div>
      <ul className={cn('m-0 grid list-none gap-2 p-0', columns === 2 && 'sm:grid-cols-2')}>
        {chunks.map((c, i) => (
          <li
            key={c.id}
            className="animate-lr-fade-up overflow-hidden rounded-xl border border-border bg-card"
            style={{ animationDelay: `${Math.min(i, 8) * 80}ms` }}
          >
            <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                {c.n !== undefined ? (
                  <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-muted text-3xs tabular-nums">
                    {c.n}
                  </span>
                ) : (
                  <AlignLeft aria-hidden className="size-3 shrink-0" />
                )}
                <span className="truncate">{c.title}</span>
              </span>
              {c.meta && (
                <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
                  {c.meta}
                </span>
              )}
            </div>
            {c.body && (
              <p className="m-0 line-clamp-4 px-3 pt-2 pb-1 text-xs leading-relaxed text-muted-foreground">
                {c.body}
              </p>
            )}
            {(c.source || c.onOpen) && (
              <div className="px-3 pb-2.5 pt-1">
                <button
                  type="button"
                  onClick={c.onOpen}
                  disabled={!c.onOpen}
                  className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full bg-muted px-2 text-2xs font-medium text-muted-foreground ring-1 ring-inset ring-border transition-colors enabled:hover:bg-accent enabled:hover:text-foreground"
                >
                  {c.badge && (
                    <span className="flex h-3.5 items-center justify-center rounded-[4px] bg-destructive px-0.5 text-[7px] font-bold text-white">
                      {c.badge}
                    </span>
                  )}
                  <span className="truncate">{c.source ?? 'Open'}</span>
                  {c.onOpen && <ArrowUpRight aria-hidden className="size-2.5 shrink-0" />}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
