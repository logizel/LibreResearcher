import { Check, ChevronDown, Sparkles } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from './cn'
import { PixelLoader } from './LoadingState'

// An expandable trace of what an agent is doing. Adapted from Beautiful UI's Thinking component
// (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md). The original plays a scripted
// demo on timers; this one shows real steps and is driven by `working`.

export interface TraceStep {
  text: string
  /** A short note after the text, such as "12 papers" or a file name. */
  detail?: string
  /** Show the detail in the mono font, for ids, files and commands. */
  mono?: boolean
}

const toStep = (s: string | TraceStep): TraceStep => (typeof s === 'string' ? { text: s } : s)

/**
 * A header ("Thinking" while working, "Thought for 4s" after) that opens a list of steps. It opens
 * by itself while the agent works and closes when it settles, unless the researcher toggled it.
 *
 * ```tsx
 * <ThinkingTrace working label="Searching the library" doneLabel="Read 12 passages"
 *   steps={['Searching passages', { text: 'Reranking', detail: '12 kept' }]} />
 * ```
 */
export function ThinkingTrace({
  working,
  label = 'Thinking',
  doneLabel = 'Done',
  steps,
  icon,
  className,
  defaultOpen,
}: {
  working: boolean
  /** The header while working. It shimmers. */
  label?: string
  /** The header once settled. */
  doneLabel?: string
  steps: (string | TraceStep)[]
  icon?: ReactNode
  className?: string
  /** Open state before the researcher touches it. Defaults to open while working. */
  defaultOpen?: boolean
}) {
  const [manual, setManual] = useState<boolean | null>(null)
  const open = manual ?? defaultOpen ?? working
  const rows = steps.map(toStep)
  const canOpen = rows.length > 0

  return (
    <div className={cn('flex w-full flex-col', className)}>
      <button
        type="button"
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        onClick={() => setManual(!open)}
        className="-mx-1.5 flex w-fit items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-100 enabled:hover:bg-accent"
      >
        <span
          className={cn(
            'flex shrink-0 transition-colors duration-200',
            working ? 'text-foreground/80' : 'text-muted-foreground',
          )}
        >
          {icon ?? <Sparkles aria-hidden className="size-4" />}
        </span>
        <span role="status" className="contents">
          {working ? (
            <span
              className="animate-lr-shimmer whitespace-nowrap bg-clip-text text-[13px] font-medium text-transparent"
              style={{
                backgroundImage:
                  'linear-gradient(90deg, var(--muted-foreground) 35%, var(--foreground) 50%, var(--muted-foreground) 65%)',
                backgroundSize: '200% 100%',
              }}
            >
              {label}
            </span>
          ) : (
            <span className="animate-lr-fade-in whitespace-nowrap text-[13px] font-medium text-foreground/80">
              {doneLabel}
            </span>
          )}
        </span>
        {canOpen && (
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3.5 text-muted-foreground transition-transform duration-300',
              open && 'rotate-180',
            )}
          />
        )}
      </button>

      {/* Grid rows animate the height from 0 to the content's own. */}
      <div
        className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
        style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0 }}
        aria-hidden={!open}
      >
        <div className="overflow-hidden">
          <ol className="relative m-0 mt-1 ml-[7px] flex list-none flex-col gap-0.5 border-l border-border p-0 py-1 pl-3.5">
            {rows.map((row, i) => {
              const current = working && i === rows.length - 1
              return (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: steps only grow at the end
                  key={i}
                  className="flex min-h-6 animate-lr-fade-up items-center gap-2 text-[12.5px]"
                >
                  {current ? (
                    <PixelLoader variant="dots" className="scale-75" />
                  ) : (
                    <Check
                      aria-hidden
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={2.5}
                    />
                  )}
                  <span
                    className={cn(
                      'min-w-0 break-words',
                      current ? 'font-medium text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {row.text}
                  </span>
                  {row.detail && (
                    <span
                      className={cn(
                        'shrink-0 text-[11.5px] text-muted-foreground/80',
                        row.mono && 'font-mono',
                      )}
                    >
                      {row.detail}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      </div>
    </div>
  )
}
