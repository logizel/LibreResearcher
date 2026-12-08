import { type ReactNode, useEffect, useRef, useState } from 'react'
import { cn } from './cn'

// Select a passage of text, and a small bar of actions floats above it. Adapted from Beautiful
// UI's Selection Actions (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md): the
// bar, its motion and its placement; the actions are the caller's.

export interface SelectionAction {
  id: string
  label: string
  icon?: ReactNode
  /** Gets the selected text, trimmed. */
  onSelect: (text: string) => void
}

/** Shortest selection that shows the bar. */
const MIN_CHARS = 3

/**
 * Wraps text the researcher can select. When a selection inside it is at least a few characters,
 * the actions float above it. The bar goes away on Escape, a click elsewhere or a new selection.
 */
export function SelectionActions({
  actions,
  children,
  className,
}: {
  actions: SelectionAction[]
  children: ReactNode
  className?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState<{ x: number; y: number; text: string } | null>(null)

  useEffect(() => {
    const read = () => {
      const el = host.current
      const sel = window.getSelection?.()
      if (!el || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
        setBar(null)
        return
      }
      const range = sel.getRangeAt(0)
      if (!el.contains(range.commonAncestorContainer)) {
        setBar(null)
        return
      }
      const text = sel.toString().trim()
      if (text.length < MIN_CHARS) {
        setBar(null)
        return
      }
      const r = range.getBoundingClientRect?.()
      const h = el.getBoundingClientRect()
      if (!r) return
      setBar({ x: r.left - h.left + r.width / 2, y: r.top - h.top, text })
    }
    const up = () => setTimeout(read, 0)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBar(null)
      else if (e.shiftKey) up()
    }
    document.addEventListener('mouseup', up)
    document.addEventListener('keyup', key)
    return () => {
      document.removeEventListener('mouseup', up)
      document.removeEventListener('keyup', key)
    }
  }, [])

  return (
    <div ref={host} className={cn('relative', className)}>
      {children}
      {bar && (
        <div
          role="toolbar"
          aria-label="Actions for the selected text"
          // Keep the selection: a mousedown on the bar would clear it before the click.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute z-40 flex -translate-x-1/2 -translate-y-full animate-lr-pop-in items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-popover-foreground shadow-floating"
          style={{ left: Math.max(bar.x, 60), top: bar.y - 6 }}
        >
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                const text = bar.text
                setBar(null)
                a.onSelect(text)
              }}
              className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors hover:bg-accent [&>svg]:size-3.5"
            >
              {a.icon}
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
