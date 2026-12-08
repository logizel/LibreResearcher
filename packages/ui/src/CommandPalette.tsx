import { Search, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { cn } from './cn'
import { GlideMenu } from './GlideMenu'
import { Kbd } from './Kbd'

// A command search: type to filter screens, commands and projects, then Enter. Adapted from
// Beautiful UI's Search (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md), with
// keyboard navigation and groups added.

export interface PaletteItem {
  id: string
  label: string
  /** The heading it is listed under, such as "Screens" or "Commands". */
  group: string
  /** A short hint on the right, such as "/plan". */
  hint?: string
  /** Extra words that should find it, such as "settings keys providers". */
  keywords?: string
  icon?: ReactNode
  onSelect: () => void
}

/** Items whose label, hint or keywords contain every word of the query, best matches first. */
export function filterPalette(items: PaletteItem[], query: string): PaletteItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  const scored = items.flatMap((item) => {
    const label = item.label.toLowerCase()
    const all = `${label} ${item.hint ?? ''} ${item.keywords ?? ''} ${item.group}`.toLowerCase()
    if (!words.every((w) => all.includes(w))) return []
    const score = label.startsWith(words[0] ?? '') ? 0 : label.includes(words[0] ?? '') ? 1 : 2
    return [{ item, score }]
  })
  return scored.sort((a, b) => a.score - b.score).map((s) => s.item)
}

export function CommandPalette({
  open,
  onOpenChange,
  items,
  placeholder = 'Search screens, commands and projects…',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: PaletteItem[]
  placeholder?: string
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const results = useMemo(() => filterPalette(items, query), [items, query])

  // biome-ignore lint/correctness/useExhaustiveDependencies: start over each time it opens
  useEffect(() => {
    setQuery('')
    setActive(0)
  }, [open])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the first match after each keystroke
  useEffect(() => setActive(0), [query])

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return
    onOpenChange(false)
    item.onSelect()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (results.length ? (a + 1) % results.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(results[active])
    }
  }

  // Group in the order the groups first appear, keeping each item's index in `results`.
  const groups: { name: string; rows: { item: PaletteItem; index: number }[] }[] = []
  results.forEach((item, index) => {
    let g = groups.find((x) => x.name === item.group)
    if (!g) {
      g = { name: item.group, rows: [] }
      groups.push(g)
    }
    g.rows.push({ item, index })
  })
  const activeId = results[active]?.id ?? null

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] animate-lr-fade-in bg-black/30" />
        <Dialog.Content
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          className="fixed top-[14vh] left-1/2 z-[81] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 animate-lr-pop-in overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-floating"
        >
          <Dialog.Title className="sr-only">Command search</Dialog.Title>
          <div className="flex h-11 items-center gap-2 border-b border-border px-3">
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <input
              // biome-ignore lint/a11y/noAutofocus: the palette exists to type into
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              aria-label="Search"
              role="combobox"
              aria-expanded
              aria-controls="lr-palette-results"
              aria-activedescendant={activeId ? `lr-palette-${activeId}` : undefined}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="flex size-6 animate-lr-fade-in items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
          {results.length === 0 ? (
            <div className="flex animate-lr-fade-in flex-col items-center justify-center gap-1 px-4 py-10">
              <span className="mb-1.5 flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground ring-1 ring-inset ring-border">
                <Search className="size-4" />
              </span>
              <span className="text-sm font-medium">No results found</span>
              <span className="text-xs text-muted-foreground">Try fewer or other words</span>
            </div>
          ) : (
            <div
              id="lr-palette-results"
              role="listbox"
              aria-label="Results"
              className="max-h-[50vh] overflow-y-auto p-1"
            >
              <GlideMenu active={activeId} highlightClassName="inset-x-0 rounded-md bg-accent">
                {groups.map((g) => (
                  <div key={g.name} className="pb-1">
                    <div className="px-2 pt-1.5 pb-1 text-2xs font-medium text-muted-foreground">
                      {g.name}
                    </div>
                    {g.rows.map(({ item, index }) => (
                      <div
                        key={item.id}
                        id={`lr-palette-${item.id}`}
                        data-menu-row={item.id}
                        role="option"
                        tabIndex={-1}
                        aria-selected={index === active}
                        onMouseMove={() => setActive(index)}
                        onClick={() => choose(item)}
                        onKeyDown={undefined}
                        className={cn(
                          'relative z-10 flex h-8 w-full cursor-default items-center gap-2 rounded-md px-2 text-left text-sm',
                          index === active ? 'text-foreground' : 'text-foreground/90',
                        )}
                      >
                        {item.icon && (
                          <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-3.5">
                            {item.icon}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint && (
                          <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                            {item.hint}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </GlideMenu>
            </div>
          )}
          <div className="flex items-center gap-3 border-t border-border px-3 py-1.5 text-2xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> move
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Enter</Kbd> open
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Esc</Kbd> close
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
