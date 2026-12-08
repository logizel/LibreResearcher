import { Check, ChevronsUpDown } from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cn } from './cn'
import { fieldClass } from './Field'

/** At most this many matches are drawn; typing more narrows the list. */
const MAX_SHOWN = 150

/** Every word of the query appears in the option, in any order: "llama 70" finds "llama-3.3-70b". */
export function matchesQuery(option: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const text = option.toLowerCase()
  return words.every((w) => text.includes(w))
}

/**
 * A text field with a searchable list under it, for long lists such as a provider's 400 models. The
 * researcher may pick from the list or type any value. Keyboard: arrows move, Enter picks, Escape
 * closes. Follows the WAI-ARIA combobox pattern.
 */
export function Combobox({
  value,
  onChange,
  options,
  placeholder,
  disabled,
  className,
  'aria-label': ariaLabel,
  renderOption,
  emptyText = 'No match. Press Enter to use what you typed.',
}: {
  value: string
  onChange: (value: string) => void
  options: string[]
  placeholder?: string
  disabled?: boolean
  className?: string
  'aria-label': string
  /** Extra marks after an option, such as a "free" badge. */
  renderOption?: (option: string) => ReactNode
  emptyText?: string
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  // While the list is open the field filters it; the first keystroke after opening replaces the
  // filter, so the whole list shows until the researcher types.
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const matches = useMemo(() => {
    const q = query ?? ''
    return options.filter((o) => matchesQuery(o, q))
  }, [options, query])
  const shown = matches.slice(0, MAX_SHOWN)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        setOpen(false)
        setQuery(null)
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  const pick = (option: string) => {
    onChange(option)
    setOpen(false)
    setQuery(null)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) setOpen(true)
      else setActive((a) => Math.min(shown.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      const option = shown[active]
      if (option && query !== null) pick(option)
      else {
        setOpen(false)
        setQuery(null)
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
      setQuery(null)
    }
  }

  const activeId = open && shown[active] !== undefined ? `${listId}-${active}` : undefined

  return (
    <div ref={root} className={cn('relative min-w-0', className)}>
      <input
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        className={cn(fieldClass, 'h-8 py-1 pr-8')}
        onFocus={() => {
          if (options.length > 0) setOpen(true)
        }}
        onClick={() => {
          if (options.length > 0) setOpen(true)
        }}
        onChange={(e) => {
          onChange(e.target.value)
          setQuery(e.target.value)
          setActive(0)
          if (options.length > 0) setOpen(true)
        }}
        onKeyDown={onKey}
      />
      <ChevronsUpDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      {open && options.length > 0 && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute top-[calc(100%+4px)] right-0 left-0 z-50 max-h-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-[var(--shadow-floating)] animate-lr-fade-up"
        >
          {shown.length === 0 && (
            <div className="px-2.5 py-2 text-xs text-muted-foreground">{emptyText}</div>
          )}
          {shown.map((option, i) => {
            const selected = option === value
            return (
              <div
                key={option}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                tabIndex={-1}
                aria-selected={selected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(option)}
                onKeyDown={undefined}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px]',
                  i === active && 'bg-accent text-accent-foreground',
                )}
              >
                <Check
                  aria-hidden
                  className={cn('size-3.5 shrink-0', selected ? 'opacity-100' : 'opacity-0')}
                />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{option}</span>
                {renderOption?.(option)}
              </div>
            )
          })}
          {matches.length > MAX_SHOWN && (
            <div className="px-2.5 py-1.5 text-2xs text-muted-foreground">
              {matches.length - MAX_SHOWN} more. Type to narrow the list.
            </div>
          )}
        </div>
      )}
    </div>
  )
}
