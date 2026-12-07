import type { Approval } from '@libre/contracts'
import { ApprovalCard, EmptyState } from '@libre/ui'
import { Inbox } from 'lucide-react'
import { ErrorNote } from '../ErrorNote'
import { useRespond } from '../useRespond'

/** Everything the agents wait on, to approve, edit or reject. */
export function Approvals({ pending }: { pending: Approval[] }) {
  const { error, respond } = useRespond()

  return (
    <section className="app-screen">
      <h1>Inbox</h1>
      <p>What the agents propose, waiting for your answer.</p>
      <ErrorNote message={error} />
      {pending.length === 0 && (
        <EmptyState
          icon={<Inbox />}
          title="Nothing is waiting for you."
          className="rounded-xl border border-dashed border-border"
        >
          When an agent needs a decision, it shows up here and in the activity panel.
        </EmptyState>
      )}
      {pending.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          onRespond={(answer) => respond(approval.id, answer)}
        />
      ))}
    </section>
  )
}
