import type { ReactNode } from 'react'

export interface AlertProps {
  children: ReactNode
  variant?: 'error' | 'warning' | 'info' | 'success'
  className?: string
}

/** A callout message for errors, warnings, info and success. */
export function Alert({ children, variant = 'info', className }: AlertProps) {
  const variants: Record<string, string> = {
    error: 'bg-danger/5 border border-danger/50 text-danger rounded-lg p-3 flex items-start gap-3',
    warning: 'bg-amber/5 border border-amber/50 text-amber rounded-lg p-3 flex items-start gap-3',
    info: 'bg-primary/5 border border-primary/50 text-primary rounded-lg p-3 flex items-start gap-3',
    success: 'bg-green/5 border border-green/50 text-green rounded-lg p-3 flex items-start gap-3',
  }
  return (
    <div
      className={`flex items-start gap-3 rounded-lg border p-3 ${variants[variant]} ${className ?? ''}`}
    >
      {children}
    </div>
  )
}
