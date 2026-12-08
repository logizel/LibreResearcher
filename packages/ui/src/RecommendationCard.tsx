import { Check } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from './Button'
import { cn } from './cn'
import { SignalMeter } from './Pills'

// An agent's recommendation with the other options a click away. Adapted from Beautiful UI's
// Recommendation Card (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md): the card
// keeps its shape, "Alternatives" opens a drawer of the other options, and picking one promotes it.

export interface RecommendationOption {
  key: string
  /** The full text of the option, shown when it is the recommendation. */
  body: ReactNode
  /** One line for the alternatives drawer. */
  short: string
  /** How strong the case for it is, 0 to 3. */
  signal: 0 | 1 | 2 | 3
  /** Words for the signal, such as "Score 0.82" or "Strong case". */
  label: string
  /** Shown under the body, such as the arguments for and against. */
  detail?: ReactNode
}

export function RecommendationCard({
  title,
  options,
  initial = 0,
  acceptLabel = 'Accept',
  acceptedLabel = 'Accepted',
  onAccept,
  disabled = false,
  footer,
  className,
}: {
  title: string
  options: RecommendationOption[]
  /** The index shown first: the agent's pick. */
  initial?: number
  acceptLabel?: string
  acceptedLabel?: string
  onAccept: (option: RecommendationOption) => void
  disabled?: boolean
  /** Anything after the actions, such as a Reject button. */
  footer?: ReactNode
  className?: string
}) {
  const [selected, setSelected] = useState(Math.min(Math.max(initial, 0), options.length - 1))
  const [open, setOpen] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const active = options[selected]
  if (!active) return null
  const others = options.map((o, i) => ({ o, i })).filter(({ i }) => i !== selected)

  return (
    <div
      className={cn(
        'w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs',
        className,
      )}
    >
      <div className="px-3.5 pt-3 pb-2">
        <div className="text-sm font-medium text-foreground">{title}</div>
        <div key={active.key} className="mt-1.5 animate-lr-fade-in text-sm leading-relaxed">
          {active.body}
        </div>
        {active.detail && (
          <div key={`${active.key}-detail`} className="mt-2 animate-lr-fade-in">
            {active.detail}
          </div>
        )}
      </div>

      {others.length > 0 && (
        <div
          className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0 }}
          aria-hidden={!open}
        >
          <div className="overflow-hidden">
            <div className="border-t border-border px-2 py-2">
              <p className="m-0 px-1.5 pb-1 text-2xs font-medium text-muted-foreground">
                Other options
              </p>
              <ul className="m-0 list-none p-0">
                {others.map(({ o, i }) => (
                  <li key={o.key}>
                    <button
                      type="button"
                      tabIndex={open ? 0 : -1}
                      onClick={() => {
                        setSelected(i)
                        setAccepted(false)
                        setOpen(false)
                      }}
                      className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-accent"
                    >
                      <SignalMeter signal={o.signal} label={o.label} />
                      <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                        {o.short}
                      </span>
                      <span className="shrink-0 text-2xs text-muted-foreground">{o.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-3.5 py-2">
        <span className="flex items-center gap-2">
          <SignalMeter signal={active.signal} label={active.label} />
          <span className="text-xs font-medium text-muted-foreground">{active.label}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {footer}
          {others.length > 0 && (
            <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
              Alternatives ({others.length})
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            disabled={disabled || accepted}
            onClick={() => {
              setAccepted(true)
              onAccept(active)
            }}
          >
            {accepted ? (
              <>
                <Check aria-hidden />
                {acceptedLabel}
              </>
            ) : (
              acceptLabel
            )}
          </Button>
        </span>
      </div>
    </div>
  )
}
