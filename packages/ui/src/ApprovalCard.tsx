import type { Approval, ApprovalResponse } from '@libre/contracts'
import { useState } from 'react'
import { Button } from './Button'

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

  return (
    <section className="lr-approval">
      <header>
        <span className="lr-approval__kind">{approval.kind}</span>
        {approval.status !== 'pending' && (
          <span className="lr-approval__status">{approval.status}</span>
        )}
      </header>
      {editing ? (
        <>
          <textarea
            className="lr-approval__editor"
            aria-label="Edit payload"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {error && (
            <p className="lr-approval__error" role="alert">
              {error}
            </p>
          )}
          <div className="lr-approval__actions">
            <Button variant="primary" onClick={sendEdit}>
              Send edit
            </Button>
            <Button onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </>
      ) : (
        <>
          <pre className="lr-approval__payload">{pretty(approval.payload)}</pre>
          {approval.status === 'pending' && (
            <div className="lr-approval__actions">
              <Button variant="primary" onClick={() => onRespond({ decision: 'approved' })}>
                Approve
              </Button>
              <Button onClick={startEditing}>Edit</Button>
              <Button variant="danger" onClick={() => onRespond({ decision: 'rejected' })}>
                Reject
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
