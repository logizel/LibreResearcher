import type { Approval, ApprovalAnswer } from '@libre/contracts'
import { Check, ChevronRight, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from './Button'
import { CodeBlock } from './CodeBlock'
import { cn } from './cn'
import { Textarea } from './Field'
import { humanize, PayloadView } from './PayloadView'
import { StatusDot } from './StatusDot'

/** What the researcher answered: an `ApprovalResponse` without its `id`. The caller adds the id. */
export type { ApprovalAnswer }

const pretty = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null'

/**
 * Shows what an agent proposes, in words, and lets the researcher approve, edit (as JSON) or
 * reject it. The raw JSON is a click away.
 */
export function ApprovalCard({
  approval,
  onRespond,
  title,
  decide = true,
}: {
  approval: Approval
  onRespond: (answer: ApprovalAnswer) => void
  /** The heading, such as "the screening". Defaults to the approval's kind. */
  title?: string
  /**
   * False when the approval is already answered elsewhere on the screen (an area's own view): the
   * card then offers only the raw data and editing it, not a second Approve and Reject.
   */
  decide?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [raw, setRaw] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  const startEditing = () => {
    setDraft(pretty(approval.payload))
    setError(null)
    setEditing(true)
  }

  const sendEdit = () => {
    let value: unknown
    try {
      value = JSON.parse(draft)
    } catch (e) {
      setError(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    setError(null)
    setEditing(false)
    onRespond({ decision: 'edited', value })
  }

  const pending = approval.status === 'pending'
  return (
    <section
      aria-label={approval.kind}
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-card p-3.5 text-card-foreground shadow-xs',
        pending ? 'border-warning/40' : 'border-border',
      )}
    >
      <header className="flex items-center gap-2">
        <StatusDot status={pending ? 'attention' : 'done'} />
        <span className="text-sm font-semibold first-letter:uppercase">
          {title ?? approval.kind}
        </span>
        {!pending && (
          <span className="ml-auto text-xs capitalize text-muted-foreground">
            {approval.status}
          </span>
        )}
      </header>
      {editing ? (
        <>
          <Textarea
            className="min-h-40 font-mono text-xs leading-relaxed"
            aria-label="Edit payload"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {error && (
            <p className="m-0 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="primary" size="sm" onClick={sendEdit}>
              Send edit
            </Button>
            <Button size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <PayloadView value={approval.payload} className="max-h-80 overflow-y-auto pr-1" />
          <button
            type="button"
            aria-expanded={raw}
            onClick={() => setRaw(!raw)}
            className="flex items-center gap-1 self-start text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className={cn('size-3.5 transition-transform', raw && 'rotate-90')} />
            {raw ? 'Hide the JSON' : 'Show as JSON'}
          </button>
          {raw && (
            <CodeBlock
              code={pretty(approval.payload)}
              language="json"
              filename={`${humanize(approval.kind).toLowerCase().replace(/ /g, '_')}.json`}
              maxHeight="18rem"
            />
          )}
          {pending && (
            <div className="flex flex-wrap gap-2">
              {decide && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onRespond({ decision: 'approved' })}
                >
                  <Check aria-hidden />
                  Approve
                </Button>
              )}
              <Button size="sm" onClick={startEditing}>
                <Pencil aria-hidden />
                {decide ? 'Edit' : 'Edit as JSON'}
              </Button>
              {decide && (
                <Button
                  variant="ghost-muted"
                  size="sm"
                  className="hover:text-destructive"
                  onClick={() => onRespond({ decision: 'rejected' })}
                >
                  <X aria-hidden />
                  Reject
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
