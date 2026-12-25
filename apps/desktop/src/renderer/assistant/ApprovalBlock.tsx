import type { Approval, Job } from '@libre/contracts'
import { type ApprovalAnswer, ApprovalCard, Button } from '@libre/ui'
import { ChevronRight, Hand } from 'lucide-react'
import { useState } from 'react'
import { approvalView } from '../approvalViews'
import { APPROVAL_TITLES } from './logic'

/** Where an approval that needs more than yes or no is answered best. */
const PLACE: Partial<Record<Approval['kind'], { path: string; label: string; text: string }>> = {
  screened_papers: {
    path: '/literature/screening',
    label: 'Review the screening',
    text: 'The screening agent suggests which papers to include, each with a reason.',
  },
  plan: {
    path: '/literature',
    label: 'Open Literature',
    text: 'The planner proposes how to search for papers.',
  },
  chosen_gap: {
    path: '/ideas',
    label: 'Choose in Ideas',
    text: 'The debate is done. Read the arguments for and against each gap, then choose one.',
  },
  experiment_setup: {
    path: '/experiments',
    label: 'Review in Experiments',
    text: 'The experiment agent proposes a setup: code, data and how it runs. Check it before it runs.',
  },
  theorem: {
    path: '/experiments',
    label: 'Review in Experiments',
    text: 'Lean will check a proof of exactly this statement. Read whether it says what you mean.',
  },
  submission: {
    path: '/writing/submission',
    label: 'Sign off in Submission',
    text: 'Every check passed. Confirm that you have read the paper and take responsibility for it.',
  },
  generic: {
    path: '/writing/reviews',
    label: 'Pick points in Reviews',
    text: 'The reviewers raised points. Choose which ones the agents should act on.',
  },
}

/** A question from an agent, answered in place. */
export function ApprovalBlock({
  approval,
  jobs,
  onRespond,
  open,
}: {
  approval: Approval
  /** To find the area whose job asks, and so its view of the approval. */
  jobs: Job[]
  onRespond: (answer: ApprovalAnswer) => void
  open: (path: string) => void
}) {
  const [details, setDetails] = useState(false)
  const View = approvalView(approval, jobs)
  // An area's own view explains the proposal and answers it in place. Without one, a short line,
  // the screen where it is answered best, and plain Approve and Reject.
  const place = View ? undefined : PLACE[approval.kind]

  return (
    <li
      aria-label={`Waiting for you: ${APPROVAL_TITLES[approval.kind]}`}
      className="flex animate-lr-fade-up flex-col gap-3 rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3"
    >
      <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-warning-text">
        <Hand aria-hidden className="size-3.5" />
        Needs your answer: {APPROVAL_TITLES[approval.kind]}
      </div>
      {place?.text && <p className="m-0 text-sm">{place.text}</p>}
      {View && <View approval={approval} onRespond={onRespond} open={open} />}
      <div className="flex flex-wrap items-center gap-2">
        {!View && (
          <Button size="sm" variant="primary" onClick={() => onRespond({ decision: 'approved' })}>
            Approve
          </Button>
        )}
        {place && (
          <Button size="sm" onClick={() => open(place.path)}>
            {place.label}
          </Button>
        )}
        {!View && (
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() => onRespond({ decision: 'rejected', reason: 'Rejected in the assistant' })}
          >
            Reject
          </Button>
        )}
        <button
          type="button"
          aria-expanded={details}
          onClick={() => setDetails(!details)}
          className="ml-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronRight
            className={
              details ? 'size-3.5 rotate-90 transition-transform' : 'size-3.5 transition-transform'
            }
          />
          {View ? 'Details' : 'Everything, or edit'}
        </button>
      </div>
      {details && (
        <ApprovalCard
          approval={approval}
          onRespond={onRespond}
          title={APPROVAL_TITLES[approval.kind]}
          decide={!View}
        />
      )}
    </li>
  )
}
