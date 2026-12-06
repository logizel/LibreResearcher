import type { ReactNode } from 'react'

export interface CardProps {
  children: ReactNode
  className?: string
}

/** A bordered surface container with soft shadow. */
export function Card({ children, className }: CardProps) {
  return (
    <div className={`rounded-xl border border-border bg-surface shadow-sm ${className ?? ''}`}>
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
    <div className={`flex flex-col gap-1.5 border-b border-border pb-4 ${className ?? ''}`}>
      {children}
    </div>
  )
}

export interface CardBodyProps {
  children: ReactNode
  className?: string
}

export function CardBody({ children, className }: CardBodyProps) {
  return <div className={`pt-4 ${className ?? ''}`}>{children}</div>
}

export interface CardFooterProps {
  children: ReactNode
  className?: string
}

export function CardFooter({ children, className }: CardFooterProps) {
  return (
    <div className={`flex items-center gap-2 border-t border-border pt-4 ${className ?? ''}`}>
      {children}
    </div>
  )
}
