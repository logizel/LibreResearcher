import { Tooltip as T } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'

/** Put once near the root, so tooltips share one open delay. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider delayDuration={400} skipDelayDuration={150}>
      {children}
    </T.Provider>
  )
}

export interface TooltipProps {
  /** What the tooltip says. Leave it out to show no tooltip. */
  content?: ReactNode
  /** One element that takes a ref, such as a button. */
  children: ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
  /** A key combination shown after the text, such as "Ctrl+B". */
  shortcut?: string
}

/** A small dark label shown on hover or focus. Styled after Orca's (MIT). */
export function Tooltip({ content, children, side = 'bottom', shortcut }: TooltipProps) {
  if (content === undefined || content === null) return children
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className={cn(
            'z-[90] flex w-fit max-w-xs animate-lr-fade-in items-center gap-2 text-balance rounded-md bg-foreground px-2.5 py-1 text-xs text-background',
          )}
        >
          {content}
          {shortcut && <span className="text-background/60">{shortcut}</span>}
        </T.Content>
      </T.Portal>
    </T.Root>
  )
}
