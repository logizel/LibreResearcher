import type { ReactNode } from 'react'
import { cn } from './cn'

// Small inline marks for running text. Adapted from Beautiful UI's ValuePill and EntityChip
// (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md), rewritten with our tokens.

export type PillTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

const TONES: Record<PillTone, string> = {
  neutral: 'bg-muted text-muted-foreground ring-border',
  success: 'bg-success/10 text-success ring-success/30',
  warning: 'bg-warning/10 text-warning-text ring-warning/30',
  danger: 'bg-destructive/10 text-destructive ring-destructive/30',
  info: 'bg-info/10 text-info ring-info/30',
}

/** A value set off in a sentence, such as a year, a score or a count. */
export function ValuePill({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode
  tone?: PillTone
  className?: string
}) {
  return (
    <span
      className={cn(
        'mx-0.5 inline-flex items-center rounded-full px-1.5 align-middle text-xs font-medium ring-1 ring-inset',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

/** A named thing in a sentence, such as a paper, a model or a source: a monogram and a name. */
export function EntityChip({
  name,
  monogram,
  className,
}: {
  name: string
  /** One or two characters in the disc. The first letter of `name` by default. */
  monogram?: string
  className?: string
}) {
  return (
    <span
      className={cn(
        'mx-0.5 inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-px pr-1.5 pl-[3px] align-middle ring-1 ring-inset ring-border',
        className,
      )}
    >
      <span
        aria-hidden
        className="flex size-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[9px] font-semibold leading-none text-background"
      >
        {monogram ?? name.charAt(0).toUpperCase()}
      </span>
      <span className="truncate text-xs font-medium text-foreground">{name}</span>
    </span>
  )
}

/**
 * Three bars for how strong a signal is, such as a gap's score: 0 is none, 3 is strong.
 * `label` is read out instead of the bars.
 */
export function SignalMeter({
  signal,
  label,
  className,
}: {
  signal: 0 | 1 | 2 | 3
  label: string
  className?: string
}) {
  const tone = signal >= 3 ? 'bg-success' : signal === 2 ? 'bg-warning' : 'bg-muted-foreground'
  return (
    <span role="img" aria-label={label} className={cn('flex items-end gap-0.5', className)}>
      {[0, 1, 2].map((bar) => (
        <span
          key={bar}
          className={cn(
            'h-2.5 w-1 rounded-full transition-colors duration-300',
            bar < signal ? tone : 'bg-border',
          )}
        />
      ))}
    </span>
  )
}

/** A score from 0 to 1 as a meter level. */
export const signalOf = (score: number | null | undefined): 0 | 1 | 2 | 3 => {
  if (score === null || score === undefined || !Number.isFinite(score)) return 0
  if (score >= 0.7) return 3
  if (score >= 0.4) return 2
  return score > 0 ? 1 : 0
}
