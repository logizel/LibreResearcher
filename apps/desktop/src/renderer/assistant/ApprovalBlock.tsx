import type { Approval } from '@libre/contracts'
import { type ApprovalAnswer, ApprovalCard, Button } from '@libre/ui'
import { ChevronRight, Hand } from 'lucide-react'
import { useState } from 'react'
import { approvalTitle, isEvidenceApproval } from './logic'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' ? [x] : [])) : []
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** The plan in words: brief, sub-questions, criteria and how many queries. */
function PlanSummary({ payload }: { payload: unknown }) {
  if (!isRecord(payload)) return null
  const brief = isRecord(payload.brief) ? payload.brief : {}
  const subQuestions = list(payload.subQuestions).flatMap((q) =>
    isRecord(q) && typeof q.text === 'string' ? [q.text] : [],
  )
  const queries = list(payload.queries).flatMap((q) =>
    isRecord(q) && typeof q.text === 'string' ? [q.text] : [],
  )
  const include = strings(brief.inclusionCriteria)
  const exclude = strings(brief.exclusionCriteria)
  return (
    <div className="flex flex-col gap-2 text-sm">
      {typeof brief.summary === 'string' && <p className="m-0 leading-relaxed">{brief.summary}</p>}
      {subQuestions.length > 0 && (
        <div>
          <div className="text-xs font-medium text-muted-foreground">Sub-questions</div>
          <ol className="m-0 mt-1 list-decimal pl-5">
            {subQuestions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ol>
        </div>
      )}
      {(include.length > 0 || exclude.length > 0) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {include.length > 0 && (
            <div>
              <div className="text-xs font-medium text-muted-foreground">Include</div>
              <ul className="m-0 mt-1 list-disc pl-5 text-xs">
                {include.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {exclude.length > 0 && (
            <div>
              <div className="text-xs font-medium text-muted-foreground">Exclude</div>
              <ul className="m-0 mt-1 list-disc pl-5 text-xs">
                {exclude.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {queries.length > 0 && (
        <p className="m-0 text-xs text-muted-foreground">
          {queries.length} search queries, such as “{queries[0]}”.
        </p>
      )}
    </div>
  )
}

function ScreeningSummary({ payload }: { payload: unknown }) {
  if (!isRecord(payload)) return null
  const decisions = list(payload.decisions).filter(isRecord)
  const included = decisions.filter((d) => d.decision === 'include').length
  return (
    <p className="m-0 text-sm">
      The screening agent proposes to include {included} of {decisions.length} papers. Each has a
      reason you can read and change in the screening table.
    </p>
  )
}

/** The extracted evidence in words: how many cells from how many papers. */
function EvidenceSummary({ payload }: { payload: unknown }) {
  if (!isRecord(payload)) return null
  const cells = list(payload.evidence).filter(isRecord)
  const papers = new Set(cells.map((c) => c.paperId)).size
  return (
    <p className="m-0 text-sm">
      The agent took {cells.length} {cells.length === 1 ? 'cell' : 'cells'} from {papers}{' '}
      {papers === 1 ? 'paper' : 'papers'}, each citing a passage. Check them in the evidence table,
      then approve.
    </p>
  )
}

/** Where an evidence-only screening approval is checked best. */
const EVIDENCE_PLACE = {
  path: '/literature/evidence',
  label: 'Review the evidence table',
  text: '',
}

/** Where an approval that needs more than yes or no is answered best. */
const PLACE: Partial<Record<Approval['kind'], { path: string; label: string; text: string }>> = {
  screened_papers: {
    path: '/literature/screening',
    label: 'Review the screening',
    text: '',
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
  onRespond,
  open,
}: {
  approval: Approval
  onRespond: (answer: ApprovalAnswer) => void
  open: (path: string) => void
}) {
  const [details, setDetails] = useState(false)
  const evidenceOnly = isEvidenceApproval(approval)
  const place = evidenceOnly ? EVIDENCE_PLACE : PLACE[approval.kind]
  const title = approvalTitle(approval)
  const simple = approval.kind === 'plan' || approval.kind === 'screened_papers'

  return (
    <li
      aria-label={`Waiting for you: ${title}`}
      className="flex animate-lr-fade-up flex-col gap-3 rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3"
    >
      <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-warning-text">
        <Hand aria-hidden className="size-3.5" />
        Needs your answer: {title}
      </div>
      {approval.kind === 'plan' && <PlanSummary payload={approval.payload} />}
      {evidenceOnly ? (
        <EvidenceSummary payload={approval.payload} />
      ) : (
        approval.kind === 'screened_papers' && <ScreeningSummary payload={approval.payload} />
      )}
      {place?.text && <p className="m-0 text-sm">{place.text}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {simple && (
          <Button size="sm" variant="primary" onClick={() => onRespond({ decision: 'approved' })}>
            {approval.kind === 'plan' ? 'Approve and search' : 'Approve'}
          </Button>
        )}
        {place && (
          <Button
            size="sm"
            variant={simple ? 'default' : 'primary'}
            onClick={() => open(place.path)}
          >
            {place.label}
          </Button>
        )}
        {simple && (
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
          Everything, or edit
        </button>
      </div>
      {details && <ApprovalCard approval={approval} onRespond={onRespond} />}
    </li>
  )
}
