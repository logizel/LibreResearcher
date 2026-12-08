import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { cn } from './cn'

// One hover layer that glides between the rows of a menu, instead of each row lighting up on its
// own. Adapted from Beautiful UI's GlideMenu (https://www.beautifului.dev/, MIT; see
// THIRD_PARTY_NOTICES.md).

/**
 * Wrap rows marked `data-menu-row`. The highlight follows the mouse and keyboard focus. Pass
 * `active` (a row's `data-menu-row` value) to pin it to a row chosen with the arrow keys.
 */
export function GlideMenu({
  children,
  className,
  highlightClassName = 'inset-x-0 rounded-md bg-accent',
  active,
}: {
  children: ReactNode
  className?: string
  highlightClassName?: string
  active?: string | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ top: number; height: number } | null>(null)
  const [visible, setVisible] = useState(false)

  const place = (row: Element | null) => {
    const container = ref.current
    if (!(row instanceof HTMLElement) || !container?.contains(row)) return
    const outer = container.getBoundingClientRect()
    const inner = row.getBoundingClientRect()
    setBox({ top: inner.top - outer.top + container.scrollTop, height: inner.height })
    setVisible(true)
  }
  const moveTo = (target: EventTarget | null) => {
    if (target instanceof Element) place(target.closest('[data-menu-row]'))
  }

  // A row picked with the keyboard moves the highlight too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: place only reads the ref
  useLayoutEffect(() => {
    if (active == null || !ref.current) return
    place(ref.current.querySelector(`[data-menu-row=${JSON.stringify(active)}]`))
  }, [active])
  const shown = visible ? box : null

  return (
    // The rows are the interactive elements; this only watches them to move the highlight.
    // biome-ignore lint/a11y/noStaticElementInteractions: a passive hover layer
    // biome-ignore lint/a11y/useKeyWithMouseEvents: focus is followed by onFocusCapture
    <div
      ref={ref}
      onMouseOver={(e) => moveTo(e.target)}
      onMouseLeave={() => setVisible(false)}
      onFocusCapture={(e) => moveTo(e.target)}
      onBlurCapture={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node | null)) setVisible(false)
      }}
      className={cn('relative', className)}
    >
      <span
        aria-hidden
        className={cn('pointer-events-none absolute', highlightClassName)}
        style={{
          top: shown?.top ?? 0,
          height: shown?.height ?? 0,
          opacity: shown ? 1 : 0,
          transition:
            'top 220ms cubic-bezier(0.23,1,0.32,1), height 220ms cubic-bezier(0.23,1,0.32,1), opacity 150ms ease',
        }}
      />
      {children}
    </div>
  )
}
