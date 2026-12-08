import { X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import { cn } from './cn'

export interface TabItem {
  id: string
  title: string
  icon?: ReactNode
  /** A mark before the title, such as a status dot. */
  mark?: ReactNode
}

export interface TabStripProps {
  tabs: TabItem[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
  /** After the last tab, such as a "+" menu. */
  end?: ReactNode
}

/** Tabs along the top of the window, as in Orca's tab bar (MIT, see THIRD_PARTY_NOTICES.md). */
export function TabStrip({ tabs, activeId, onSelect, onClose, end }: TabStripProps) {
  const list = useRef<HTMLDivElement>(null)
  // The active tab is always in view, also when many tabs no longer fit.
  useEffect(() => {
    if (!activeId) return
    const el = list.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`)
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeId])

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div
        ref={list}
        role="tablist"
        aria-label="Open screens"
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              className={cn(
                // Tabs shrink, as in a browser, down to a readable width; then the strip scrolls.
                'group relative flex h-7 w-[11rem] min-w-[6.5rem] max-w-[13rem] shrink items-center rounded-md border text-[13px] transition-colors',
                active
                  ? 'border-border bg-background text-foreground shadow-xs'
                  : 'border-transparent text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={tab.title}
                onClick={() => onSelect(tab.id)}
                onAuxClick={(e) => {
                  // A middle click closes the tab, as in a browser.
                  if (e.button === 1) onClose(tab.id)
                }}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md pl-2.5 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-3.5 [&_svg]:shrink-0"
              >
                {tab.mark}
                {tab.icon}
                <span className="min-w-0 truncate">{tab.title}</span>
              </button>
              <button
                type="button"
                aria-label={`Close ${tab.title}`}
                onClick={() => onClose(tab.id)}
                className={cn(
                  'mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring',
                  active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                )}
              >
                <X className="size-3" aria-hidden />
              </button>
            </div>
          )
        })}
      </div>
      {end}
    </div>
  )
}
