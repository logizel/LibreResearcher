import type { Approval, ApprovalResponse } from '@libre/contracts'
import { Check, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from './Button'
import { CodeBlock } from './CodeBlock'
import { cn } from './cn'
import { Textarea } from './Field'
import { StatusDot } from './StatusDot'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** What the researcher answered: an `ApprovalResponse` without its `id`. The caller adds the id. */
export type ApprovalAnswer = DistributiveOmit<ApprovalResponse, 'id'>

const pretty = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null'

/** Shows what an agent proposes and lets the researcher approve, edit (as JSON) or reject it. */
export function ApprovalCard({
  approval,
  onRespond,
}: {
  approval: Approval
  onRespond: (answer: ApprovalAnswer) => void
}) {
  const [editing, setEditing] = useState(false)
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
        <span className="text-sm font-semibold">{approval.kind}</span>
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
          <CodeBlock
            code={pretty(approval.payload)}
            language="json"
            filename={`${approval.kind}.json`}
            maxHeight="18rem"
          />
          {pending && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => onRespond({ decision: 'approved' })}
              >
                <Check aria-hidden />
                Approve
              </Button>
              <Button size="sm" onClick={startEditing}>
                <Pencil aria-hidden />
                Edit
              </Button>
              <Button
                variant="ghost-muted"
                size="sm"
                className="hover:text-destructive"
                onClick={() => onRespond({ decision: 'rejected' })}
              >
                <X aria-hidden />
                Reject
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
