import type { ReactNode } from 'react'
import { cn } from './cn'

export interface CardProps {
  children: ReactNode
  className?: string
}

/** A bordered surface. Styled after Orca's card (MIT, see THIRD_PARTY_NOTICES.md). */
export function Card({ children, className }: CardProps) {
  return (
    <div
      className={cn(
        'flex flex-col rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs',
        className,
      )}
    >
      {children}
    </div>
  )
}

export interface CardHeaderProps {
  children: ReactNode
  className?: string
}

export function CardHeader({ children, className }: CardHeaderProps) {
  return (
    <div className={cn('flex flex-col gap-1 border-b border-border pb-3', className)}>
      {children}
    </div>
  )
}

/** A card's title: one short line. */
export function CardTitle({ children, className }: CardHeaderProps) {
  return <div className={cn('font-semibold leading-tight', className)}>{children}</div>
}

/** A line of muted text under a card's title. */
export function CardDescription({ children, className }: CardHeaderProps) {
  return <div className={cn('text-sm text-muted-foreground', className)}>{children}</div>
}

export interface CardBodyProps {
  children: ReactNode
  className?: string
}

export function CardBody({ children, className }: CardBodyProps) {
  return <div className={cn('pt-3', className)}>{children}</div>
}

export interface CardFooterProps {
  children: ReactNode
  className?: string
}

export function CardFooter({ children, className }: CardFooterProps) {
  return (
    <div className={cn('flex items-center gap-2 border-t border-border pt-3', className)}>
      {children}
    </div>
  )
}
