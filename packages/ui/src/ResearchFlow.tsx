import { Check } from 'lucide-react'
import { Fragment } from 'react'
import { cn } from './cn'
import { PixelLoader } from './LoadingState'

// The steps of a long piece of work as connected cards on a dotted canvas, so the researcher sees
// what is done, what runs now and what comes next. The canvas and card shapes follow Beautiful
// UI's Flowchart (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md).

export type FlowState = 'done' | 'running' | 'now' | 'next' | 'skipped'

export interface FlowStep {
  id: string
  label: string
  state: FlowState
  /** A short line under the label, such as "42 papers". */
  detail?: string
  /** Optional steps are drawn dashed. */
  optional?: boolean
  onClick?: () => void
}

const STATE_TEXT: Record<FlowState, string> = {
  done: 'done',
  running: 'running',
  now: 'to do now',
  next: 'later',
  skipped: 'skipped',
}

export function ResearchFlow({
  steps,
  label = 'Research flow',
  className,
}: {
  steps: FlowStep[]
  label?: string
  className?: string
}) {
  return (
    <nav
      aria-label={label}
      className={cn('relative overflow-x-auto rounded-xl border border-border', className)}
      style={{
        backgroundImage:
          'radial-gradient(color-mix(in srgb, var(--foreground) 14%, transparent) 1px, transparent 1.25px)',
        backgroundSize: '14px 14px',
        scrollbarWidth: 'none',
      }}
    >
      <ol className="m-0 flex w-max list-none items-center gap-0 p-2.5">
        {steps.map((s, i) => {
          const Tag = s.onClick ? 'button' : 'span'
          return (
            <Fragment key={s.id}>
              {i > 0 && (
                <li
                  aria-hidden
                  className={cn(
                    'h-px w-4 shrink-0',
                    s.state === 'done' || s.state === 'running' || s.state === 'now'
                      ? 'bg-foreground/40'
                      : 'bg-border',
                  )}
                />
              )}
              <li className="shrink-0">
                <Tag
                  {...(s.onClick ? { type: 'button' as const, onClick: s.onClick } : {})}
                  aria-current={s.state === 'now' || s.state === 'running' ? 'step' : undefined}
                  aria-label={`${s.label}: ${STATE_TEXT[s.state]}${s.detail ? `, ${s.detail}` : ''}`}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg border bg-card px-2 py-1 text-left transition-[background-color,border-color,box-shadow]',
                    s.optional && 'border-dashed',
                    s.state === 'now' && 'border-primary/50 shadow-xs ring-2 ring-primary/10',
                    s.state === 'running' && 'border-primary/40',
                    (s.state === 'next' || s.state === 'skipped') && 'opacity-70',
                    s.onClick && 'hover:bg-accent',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded-full text-3xs font-semibold tabular-nums',
                      s.state === 'done'
                        ? 'bg-success text-white'
                        : s.state === 'now'
                          ? 'bg-primary text-primary-foreground'
                          : s.state === 'running'
                            ? ''
                            : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {s.state === 'done' ? (
                      <Check className="size-2.5" strokeWidth={3.5} />
                    ) : s.state === 'running' ? (
                      <PixelLoader className="scale-75" />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className="flex flex-col leading-tight">
                    <span
                      className={cn(
                        'whitespace-nowrap text-xs font-medium',
                        s.state === 'skipped' && 'line-through',
                      )}
                    >
                      {s.label}
                    </span>
                    {s.detail && (
                      <span className="whitespace-nowrap text-3xs text-muted-foreground">
                        {s.detail}
                      </span>
                    )}
                  </span>
                </Tag>
              </li>
            </Fragment>
          )
        })}
      </ol>
    </nav>
  )
}
