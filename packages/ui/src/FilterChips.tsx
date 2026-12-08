import { cn } from './cn'

// Status chips that filter a list, each with its count. Adapted from Beautiful UI's Filter Table
// (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md).

export interface FilterOption<K extends string> {
  key: K
  label: string
  count?: number
  /** A small dot before the label. */
  tone?: 'success' | 'warning' | 'danger' | 'info' | 'muted'
}

const DOTS = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-destructive',
  info: 'bg-info',
  muted: 'bg-muted-foreground',
}

export function FilterChips<K extends string>({
  options,
  value,
  onChange,
  label = 'Filter',
  className,
}: {
  options: FilterOption<K>[]
  value: K
  onChange: (key: K) => void
  label?: string
  className?: string
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset
    <div
      role="group"
      aria-label={label}
      className={cn('-mx-1 flex items-center gap-1 overflow-x-auto px-1 py-1', className)}
      style={{ scrollbarWidth: 'none' }}
    >
      {options.map((o) => {
        const active = o.key === value
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.key)}
            className={cn(
              'flex h-[26px] shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-[background-color,box-shadow,color] duration-200',
              active
                ? 'bg-card text-foreground shadow-xs ring-1 ring-border'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {o.tone && <span className={cn('size-1.5 rounded-full', DOTS[o.tone])} />}
            {o.label}
            {o.count !== undefined && (
              <span
                className={cn(
                  'rounded-[4px] px-1 text-3xs tabular-nums',
                  active ? 'bg-muted text-muted-foreground' : 'text-muted-foreground',
                )}
              >
                {o.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
