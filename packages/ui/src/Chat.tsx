import { ArrowUp, Check, ChevronRight, Sparkles, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Button } from './Button'
import { cn } from './cn'
import { PixelLoader } from './LoadingState'
import { StreamingText } from './StreamingText'

// Chat building blocks for agent work. The shapes, motion and spacing follow Beautiful UI
// (github.com/TurboKach/ai-native-react-components, MIT; see THIRD_PARTY_NOTICES.md), rewritten
// with props and this package's tokens.

/** A light sweep across a label, for work in progress. */
export function Shimmer({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn('inline-block animate-lr-shimmer bg-clip-text text-transparent', className)}
      style={{
        backgroundImage:
          'linear-gradient(90deg, var(--muted-foreground) 35%, var(--foreground) 50%, var(--muted-foreground) 65%)',
        backgroundSize: '200% 100%',
      }}
    >
      {children}
    </span>
  )
}

/** The scrolling column of a conversation. */
export function ChatThread({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ol aria-label="Conversation" className={cn('flex flex-col gap-5', className)}>
      {children}
    </ol>
  )
}

/** What the researcher wrote: a soft block on the right. */
export function UserMessage({ children, time }: { children: ReactNode; time?: string }) {
  return (
    <li className="flex animate-lr-fade-up flex-col items-end gap-1 pl-16">
      <div className="whitespace-pre-wrap rounded-2xl bg-muted px-3.5 py-2 text-sm leading-relaxed text-foreground">
        {children}
      </div>
      {time && <span className="text-2xs text-muted-foreground">{time}</span>}
    </li>
  )
}

export interface MessageSource {
  /** The number shown in the text, such as 1 for "[1]". */
  n: number
  /** The id the answer may name in its text, such as a passage id. It shows as chip `n`. */
  id?: string
  title: string
  detail?: string
  quote?: string
  onOpen?: () => void
}

/**
 * An answer: text, then the sources it rests on, as small cards. When the text is a string, ids
 * and "[n]" in it become numbered source chips, and `stream` makes it stream in word by word.
 */
export function AssistantMessage({
  children,
  sources = [],
  label = 'Assistant',
  actions,
  stream = false,
  copy = false,
}: {
  children: ReactNode
  sources?: MessageSource[]
  label?: string
  actions?: ReactNode
  /** Stream the text in. Use it for an answer that just arrived, not for history. */
  stream?: boolean
  /** Offer a Copy action under the text. */
  copy?: boolean
}) {
  return (
    <li className="flex animate-lr-fade-up flex-col gap-2 pr-10">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Sparkles aria-hidden className="size-3.5 text-primary" />
        {label}
      </div>
      {typeof children === 'string' ? (
        <StreamingText
          text={children}
          animate={stream}
          copy={copy}
          citations={sources.map((s) => ({ n: s.n, id: s.id, title: s.title, onOpen: s.onOpen }))}
        />
      ) : (
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
          {children}
        </div>
      )}
      {sources.length > 0 && (
        <ul aria-label="Sources" className="grid gap-1.5 sm:grid-cols-2">
          {sources.map((s) => (
            <li key={s.n}>
              <button
                type="button"
                onClick={s.onOpen}
                disabled={!s.onOpen}
                className="flex w-full flex-col gap-0.5 rounded-lg border border-border bg-card px-2.5 py-2 text-left transition-colors enabled:hover:bg-accent"
              >
                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-muted text-3xs tabular-nums">
                    {s.n}
                  </span>
                  <span className="truncate">{s.title}</span>
                </span>
                {s.detail && <span className="text-2xs text-muted-foreground">{s.detail}</span>}
                {s.quote && (
                  <span className="line-clamp-2 text-2xs text-muted-foreground">“{s.quote}”</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {actions && <div className="flex flex-wrap gap-1.5">{actions}</div>}
    </li>
  )
}

export type TaskState = 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled'

function TaskIcon({ state }: { state: TaskState }) {
  if (state === 'running' || state === 'queued') {
    return (
      <span className="relative inline-flex size-5 shrink-0 items-center justify-center">
        {state === 'running' ? (
          <PixelLoader label="Working" />
        ) : (
          <PixelLoader label="Waiting to start" variant="orbit" className="opacity-60" />
        )}
      </span>
    )
  }
  const tone =
    state === 'done'
      ? 'bg-success'
      : state === 'failed'
        ? 'bg-destructive'
        : state === 'waiting'
          ? 'bg-warning'
          : 'bg-muted-foreground'
  return (
    <span
      role="img"
      aria-label={
        { done: 'Done', failed: 'Failed', waiting: 'Needs you', cancelled: 'Cancelled' }[state]
      }
      className={cn(
        'inline-flex size-5 shrink-0 animate-lr-pop-in items-center justify-center rounded-full text-white',
        tone,
      )}
    >
      {state === 'done' ? (
        <Check className="size-3" strokeWidth={3.5} />
      ) : state === 'failed' || state === 'cancelled' ? (
        <X className="size-3" strokeWidth={3.5} />
      ) : (
        <span className="size-1.5 rounded-full bg-white" />
      )}
    </span>
  )
}

const STATE_PILL: Partial<Record<TaskState, { text: string; className: string }>> = {
  done: { text: 'Done', className: 'bg-success/15 text-success' },
  failed: { text: 'Failed', className: 'bg-destructive/15 text-destructive' },
  waiting: { text: 'Needs you', className: 'bg-warning/15 text-warning-text' },
  cancelled: { text: 'Cancelled', className: 'bg-muted text-muted-foreground' },
  queued: { text: 'Queued', className: 'bg-muted text-muted-foreground' },
}

const elapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** Seconds since `since`, updated every second while `live`. */
function useElapsed(since: number, until: number | null, live: boolean): string {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live])
  return elapsed((until ?? now) - since)
}

/**
 * One agent's job in the conversation: a status icon, what it does, how long it took, and its
 * steps, which open like a thinking trace.
 */
export function AgentTask({
  title,
  area,
  state,
  startedAt,
  finishedAt = null,
  steps = [],
  error,
  progress,
  actions,
}: {
  title: string
  /** Which area's agent, such as "Literature". */
  area?: string
  state: TaskState
  startedAt: number
  finishedAt?: number | null
  /** Progress messages, oldest first. The last one shows while it runs. */
  steps?: string[]
  error?: string | null
  /** Done and total, for a small bar. */
  progress?: { done: number; total: number } | null
  actions?: ReactNode
}) {
  const live = state === 'running' || state === 'queued'
  const [open, setOpen] = useState(false)
  const time = useElapsed(startedAt, finishedAt, live)
  const current = steps[steps.length - 1]
  const pill = STATE_PILL[state]
  const pct =
    progress && progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : null

  return (
    <li className="flex animate-lr-fade-up flex-col gap-1.5 rounded-xl border border-border bg-card px-3 py-2.5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        disabled={steps.length === 0 && !error}
        className="flex w-full items-center gap-2.5 text-left"
      >
        <TaskIcon state={state} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">
            {live ? <Shimmer>{title}</Shimmer> : title}
          </span>
          {(area || (live && current)) && (
            <span className="truncate text-xs text-muted-foreground">
              {live && current ? current : area}
            </span>
          )}
        </span>
        {pill && (
          <span
            className={cn(
              'inline-flex h-5 shrink-0 items-center rounded-full px-2 text-2xs font-medium',
              pill.className,
            )}
          >
            {pill.text}
          </span>
        )}
        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
          {time}
        </span>
        {(steps.length > 0 || error) && (
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          />
        )}
      </button>
      {pct !== null && live && (
        <div className="ml-[30px] h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      {error && state === 'failed' && <p className="ml-[30px] text-xs text-destructive">{error}</p>}
      {steps.length > 0 && (
        // Grid rows animate the height from 0 to the list's own, like the thinking trace.
        <div
          aria-hidden={!open}
          className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
          style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0 }}
        >
          <div className="overflow-hidden">
            <ol className="relative m-0 ml-2.5 flex list-none flex-col gap-0.5 border-l border-border p-0 py-1 pl-4">
              {steps.map((s, i) => {
                const current = live && i === steps.length - 1
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: steps only grow at the end
                    key={i}
                    className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground"
                  >
                    {current ? (
                      <PixelLoader variant="dots" className="scale-75" />
                    ) : (
                      <Check aria-hidden className="size-3 shrink-0" strokeWidth={2.5} />
                    )}
                    <span className={cn('min-w-0 break-words', current && 'text-foreground')}>
                      {s}
                    </span>
                  </li>
                )
              })}
            </ol>
          </div>
        </div>
      )}
      {actions && <div className="ml-[30px] flex flex-wrap gap-1.5">{actions}</div>}
    </li>
  )
}

/** The agent's suggestion for what to do now, with one main action. */
export function SuggestionCard({
  title,
  children,
  action,
  secondary,
}: {
  title: string
  children?: ReactNode
  action?: { label: string; onClick: () => void; disabled?: boolean }
  secondary?: ReactNode
}) {
  return (
    <li
      aria-label="Next step"
      className="flex animate-lr-fade-up flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-3"
    >
      <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-primary">
        <Sparkles aria-hidden className="size-3.5" />
        Next step
      </div>
      <div className="text-sm font-medium">{title}</div>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
      {(action || secondary) && (
        <div className="flex flex-wrap items-center gap-2">
          {action && (
            <Button size="sm" variant="primary" onClick={action.onClick} disabled={action.disabled}>
              {action.label}
            </Button>
          )}
          {secondary}
        </div>
      )}
    </li>
  )
}

/** A short system line in the thread, such as "You approved the plan". */
export function ChatNote({ children }: { children: ReactNode }) {
  return (
    <li className="flex animate-lr-fade-up items-center gap-2 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      <span>{children}</span>
      <span className="h-px flex-1 bg-border" />
    </li>
  )
}

/** The send button of a composer. */
export function SendButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Send"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-lg transition-[background-color,transform] enabled:active:scale-95',
        disabled ? 'bg-border text-muted-foreground' : 'bg-foreground text-background',
      )}
    >
      <ArrowUp className="size-4" strokeWidth={2.4} />
    </button>
  )
}
