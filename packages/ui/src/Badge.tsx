import type { ReactNode } from 'react'

export interface BadgeProps {
  children: ReactNode
  variant?: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'muted'
  className?: string
}

/** A small status indicator. */
export function Badge({ children, variant = 'default', className }: BadgeProps) {
  const variants: Record<string, string> = {
    default: 'bg-surface border border-border text-text',
    primary: 'bg-primary/10 border-primary/20 text-primary',
    success: 'bg-green/10 border-green/20 text-green',
    warning: 'bg-amber/10 border-amber/20 text-amber',
    danger: 'bg-danger/10 border-danger/20 text-danger',
    muted: 'bg-surface border border-border text-text-muted',
  }
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border ${variants[variant]} ${className ?? ''}`}
    >
      {children}
    </span>
  )
}
