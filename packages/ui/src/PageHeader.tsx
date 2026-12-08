import type { ReactNode } from 'react'
import { cn } from './cn'

/** The top of a screen: a title, one line on what it is for, and its main actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  /** A small label above the title, such as the area name. */
  eyebrow?: string
  className?: string
}) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-3', className)}>
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow && (
          <span className="text-2xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {eyebrow}
          </span>
        )}
        <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {description && (
          <p className="m-0 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** One number with its label, for a row of stats at the top of a screen. */
export function StatTile({
  label,
  value,
  hint,
  tone = 'default',
  className,
}: {
  label: string
  value: ReactNode
  /** A short line under the number, such as "of 72 included". */
  hint?: ReactNode
  tone?: 'default' | 'success' | 'warning' | 'muted'
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card px-4 py-3',
        className,
      )}
    >
      <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
      <span
        className={cn(
          'text-2xl font-semibold tabular-nums tracking-tight',
          tone === 'success' && 'text-success',
          tone === 'warning' && 'text-warning-text',
          tone === 'muted' && 'text-muted-foreground',
        )}
      >
        {value}
      </span>
      {hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
    </div>
  )
}

/** A thin bar for done out of total. */
export function ProgressBar({
  done,
  total,
  className,
  label,
}: {
  done: number
  total: number
  className?: string
  label?: string
}) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-500"
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}
