import type { Approval, Job } from '@libre/contracts'
import { ApprovalCard, EmptyState } from '@libre/ui'
import { Inbox } from 'lucide-react'
import { useState } from 'react'
import { approvalView } from '../approvalViews'
import { APPROVAL_TITLES } from '../assistant/logic'
import { ErrorNote } from '../ErrorNote'
import { useRespond } from '../useRespond'

/** One approval: the area's own view when it has one, with the raw proposal a click away. */
function InboxItem({
  approval,
  jobs,
  open,
  respond,
}: {
  approval: Approval
  jobs: Job[]
  open?: (path: string) => void
  respond: ReturnType<typeof useRespond>['respond']
}) {
  const View = approvalView(approval, jobs)
  const [raw, setRaw] = useState(false)
  const onRespond = (answer: Parameters<typeof respond>[1]) => respond(approval.id, answer)
  if (!View) {
    return (
      <ApprovalCard
        approval={approval}
        onRespond={onRespond}
        title={APPROVAL_TITLES[approval.kind]}
      />
    )
  }
  return (
    <section
      aria-label={APPROVAL_TITLES[approval.kind]}
      className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-card p-3.5"
    >
      <h2 className="m-0 text-sm font-semibold first-letter:uppercase">
        {APPROVAL_TITLES[approval.kind]}
      </h2>
      <View approval={approval} onRespond={onRespond} open={open} />
      <button
        type="button"
        aria-expanded={raw}
        onClick={() => setRaw(!raw)}
        className="self-start text-xs text-muted-foreground hover:text-foreground"
      >
        {raw ? 'Hide the details' : 'Everything, or edit'}
      </button>
      {raw && (
        <ApprovalCard
          approval={approval}
          onRespond={onRespond}
          title={APPROVAL_TITLES[approval.kind]}
        />
      )}
    </section>
  )
}

/** Everything the agents wait on, to approve, edit or reject. */
export function Approvals({
  pending,
  jobs = [],
  open,
}: {
  pending: Approval[]
  /** To find each approval's area, and so its view. */
  jobs?: Job[]
  open?: (path: string) => void
}) {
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
        <InboxItem
          key={approval.id}
          approval={approval}
          jobs={jobs}
          open={open}
          respond={respond}
        />
      ))}
    </section>
  )
}
