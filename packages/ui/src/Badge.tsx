import type { ReactNode } from 'react'
import { cn } from './cn'

export interface BadgeProps {
  children: ReactNode
  variant?: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'muted' | 'outline'
  className?: string
}

const variants: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'border-border bg-secondary text-secondary-foreground',
  primary: 'border-transparent bg-primary text-primary-foreground',
  success: 'border-success/25 bg-success/10 text-success',
  warning: 'border-warning/25 bg-warning/10 text-warning-text',
  danger: 'border-destructive/25 bg-destructive/10 text-destructive',
  muted: 'border-border text-muted-foreground',
  outline: 'border-border text-foreground',
}

/** A small status label. Styled after Orca's badge (MIT, see THIRD_PARTY_NOTICES.md). */
export function Badge({ children, variant = 'default', className }: BadgeProps) {
  return (
    <span
      data-variant={variant}
      className={cn(
        'inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium [&>svg]:size-3',
        variants[variant],
        className,
      )}
    >
      {children}
    </span>
  )
}
