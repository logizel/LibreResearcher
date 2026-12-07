import { AtSign, Slash, X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { SendButton } from './Chat'
import { cn } from './cn'

// The composer. Its shape follows Beautiful UI's Prompt Bar (MIT, see THIRD_PARTY_NOTICES.md):
// `/` opens commands, `@` adds a source, and the send button turns solid when there is text.

export interface PromptCommand {
  /** Typed after the slash, such as `draft`. */
  id: string
  label: string
  description: string
  /** What may follow the command, shown greyed, such as "what to change". */
  argHint?: string
}

export interface PromptMention {
  id: string
  label: string
  detail?: string
}

const MAX_ITEMS = 8

/** The `/word` or `@word` being typed at the caret, if any. */
export function tokenAt(
  text: string,
  caret: number,
): { kind: '/' | '@'; query: string; start: number } | null {
  const before = text.slice(0, caret)
  const slash = before.match(/^\/(\S*)$/)
  if (slash) return { kind: '/', query: slash[1] ?? '', start: 0 }
  const at = before.match(/(?:^|\s)@([^\s@]*)$/)
  if (at) return { kind: '@', query: at[1] ?? '', start: caret - (at[1]?.length ?? 0) - 1 }
  return null
}

export function PromptBar({
  value,
  onChange,
  onSubmit,
  commands = [],
  mentions = [],
  attached = [],
  onAttach,
  onDetach,
  placeholder = 'Ask anything, or type / for commands',
  disabled = false,
  busy = false,
  footer,
  autoFocus = false,
  className,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  commands?: PromptCommand[]
  /** Sources that `@` can add, such as papers. */
  mentions?: PromptMention[]
  attached?: PromptMention[]
  onAttach?: (m: PromptMention) => void
  onDetach?: (id: string) => void
  placeholder?: string
  disabled?: boolean
  /** True while the last message is being sent; sending again is blocked. */
  busy?: boolean
  /** Left side of the bottom row: chips, the model in use. */
  footer?: ReactNode
  autoFocus?: boolean
  className?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)

  const token = tokenAt(value, caret)
  const items = useMemo(() => {
    if (!token) return []
    const q = token.query.toLowerCase()
    if (token.kind === '/') {
      return commands
        .filter((c) => c.id.startsWith(q) || c.label.toLowerCase().includes(q))
        .slice(0, MAX_ITEMS)
        .map((c) => ({ key: c.id, title: `/${c.id}`, sub: c.description, hint: c.argHint, c }))
    }
    const taken = new Set(attached.map((a) => a.id))
    return mentions
      .filter((m) => !taken.has(m.id) && m.label.toLowerCase().includes(q))
      .slice(0, MAX_ITEMS)
      .map((m) => ({ key: m.id, title: m.label, sub: m.detail, hint: undefined, m }))
  }, [token, commands, mentions, attached])
  const menuKey = token ? `${token.kind}${token.start}` : null
  const menuOpen = items.length > 0 && menuKey !== dismissed

  // biome-ignore lint/correctness/useExhaustiveDependencies: start at the top when the menu changes
  useEffect(() => {
    setActive(0)
  }, [menuKey, items.length])

  // Grow with the text, up to about eight lines.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measure on every change of value
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [value])

  const pick = (index: number) => {
    const item = items[index]
    if (!item || !token) return
    if ('c' in item && item.c) {
      const next = `/${item.c.id} `
      onChange(next)
      setCaret(next.length)
    } else if ('m' in item && item.m) {
      const next = (value.slice(0, token.start) + value.slice(caret)).replace(/\s{2,}/g, ' ')
      onChange(next)
      setCaret(token.start)
      onAttach?.(item.m)
    }
    requestAnimationFrame(() => ref.current?.focus())
  }

  const canSend = value.trim().length > 0 && !disabled && !busy

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActive((active + 1) % items.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((active - 1 + items.length) % items.length)
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        pick(active)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(menuKey)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (canSend) onSubmit()
    }
  }

  return (
    <div className={cn('relative', className)}>
      {menuOpen && token && (
        <div
          role="listbox"
          aria-label={token.kind === '/' ? 'Commands' : 'Sources'}
          className="absolute inset-x-0 bottom-full z-20 mb-2 animate-lr-pop-in overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-floating"
        >
          <div className="px-2 pt-1 pb-1.5 text-3xs font-semibold uppercase tracking-wide text-muted-foreground">
            {token.kind === '/' ? 'Commands' : 'Add a paper to your question'}
          </div>
          {items.map((item, i) => (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(i)
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm',
                i === active ? 'bg-accent text-accent-foreground' : 'text-foreground',
              )}
            >
              {token.kind === '/' ? (
                <Slash aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <AtSign aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="shrink-0 font-medium">{item.title}</span>
              {item.hint && (
                <span className="shrink-0 text-xs text-muted-foreground/70">{item.hint}</span>
              )}
              {item.sub && (
                <span className="ml-auto truncate pl-3 text-xs text-muted-foreground">
                  {item.sub}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the frame focuses the textarea, which has its own label */}
      <div
        role="presentation"
        onClick={() => ref.current?.focus()}
        className={cn(
          'flex cursor-text flex-col gap-2 rounded-2xl border border-border bg-card p-3 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring/60 focus-within:shadow-[0_0_0_3px] focus-within:shadow-ring/15',
          disabled && 'opacity-60',
        )}
      >
        {attached.length > 0 && (
          <ul aria-label="Added papers" className="flex flex-wrap gap-1">
            {attached.map((a) => (
              <li
                key={a.id}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-1.5 text-xs"
              >
                <AtSign aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{a.label}</span>
                <button
                  type="button"
                  aria-label={`Remove ${a.label}`}
                  onClick={() => onDetach?.(a.id)}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={value}
          disabled={disabled}
          // biome-ignore lint/a11y/noAutofocus: the composer is the screen's main control
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label="Message"
          onChange={(e) => {
            onChange(e.target.value)
            setCaret(e.target.selectionStart)
            setDismissed(null)
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          className="max-h-[200px] min-h-6 w-full resize-none bg-transparent text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {footer}
          </div>
          <SendButton disabled={!canSend} onClick={onSubmit} />
        </div>
      </div>
    </div>
  )
}
