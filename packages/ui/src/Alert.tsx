import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'

export interface AlertProps {
  children: ReactNode
  variant?: 'error' | 'warning' | 'info' | 'success'
  className?: string
}

const variants = {
  error: { tone: 'border-destructive/30 bg-destructive/5 text-destructive', Icon: CircleAlert },
  warning: { tone: 'border-warning/30 bg-warning/10 text-warning-text', Icon: TriangleAlert },
  info: { tone: 'border-border bg-muted text-foreground', Icon: Info },
  success: { tone: 'border-success/30 bg-success/10 text-success', Icon: CircleCheck },
}

/** A callout for errors, warnings, info and success. */
export function Alert({ children, variant = 'info', className }: AlertProps) {
  const { tone, Icon } = variants[variant]
  return (
    <div
      // Errors are announced to screen readers the moment they appear.
      role={variant === 'error' ? 'alert' : undefined}
      data-variant={variant}
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
        tone,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
