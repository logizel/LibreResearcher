import type { ApprovalViewProps } from '@libre/contracts'
import { Button, Icon } from '@libre/ui'
import { useState } from 'react'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' && x.trim() ? [x] : [])) : []
const texts = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.flatMap((x) => (isRecord(x) && typeof x.text === 'string' ? [x.text] : []))
    : []

/** What `literature.plan` sends with `plan`, read with care: a model wrote it. */
export function readPlan(payload: unknown) {
  const p = isRecord(payload) ? payload : {}
  const brief = isRecord(p.brief) ? p.brief : {}
  return {
    summary: typeof brief.summary === 'string' ? brief.summary : '',
    include: strings(brief.inclusionCriteria),
    exclude: strings(brief.exclusionCriteria),
    subQuestions: texts(p.subQuestions),
    queries: texts(p.queries),
  }
}

/**
 * `plan` in the Assistant, the Inbox and the activity panel: the planner explains its plan in
 * plain sentences, then the researcher approves it, which starts the search, or rejects it.
 */
export function PlanApproval({ approval, onRespond }: ApprovalViewProps) {
  const plan = readPlan(approval.payload)
  const [allQueries, setAllQueries] = useState(false)
  const shownQueries = allQueries ? plan.queries : plan.queries.slice(0, 3)

  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed">
      <p className="m-0">
        Here is the search plan I put together.
        {plan.summary && <> {plan.summary}</>}
      </p>

      {plan.subQuestions.length > 0 && (
        <div>
          <p className="m-0">
            I will look for papers that answer {plan.subQuestions.length}{' '}
            {plan.subQuestions.length === 1 ? 'question' : 'questions'}:
          </p>
          <ol className="m-0 mt-1 flex list-decimal flex-col gap-0.5 pl-5">
            {plan.subQuestions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ol>
        </div>
      )}

      {(plan.include.length > 0 || plan.exclude.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {plan.include.length > 0 && (
            <div className="rounded-lg border border-success/25 bg-success/5 px-3 py-2">
              <p className="m-0 text-xs font-medium text-success">I will keep papers that</p>
              <ul className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-4 text-[13px]">
                {plan.include.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {plan.exclude.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
              <p className="m-0 text-xs font-medium text-muted-foreground">
                I will leave out papers that
              </p>
              <ul className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-4 text-[13px]">
                {plan.exclude.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {plan.queries.length > 0 && (
        <div>
          <p className="m-0">
            To find them I will run {plan.queries.length}{' '}
            {plan.queries.length === 1 ? 'search' : 'searches'} across the paper sources, such as:
          </p>
          <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
            {shownQueries.map((q) => (
              <li
                key={q}
                className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-[13px]"
              >
                <Icon.Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 break-words">{q}</span>
              </li>
            ))}
          </ul>
          {plan.queries.length > 3 && (
            <button
              type="button"
              onClick={() => setAllQueries(!allQueries)}
              className="mt-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {allQueries ? 'Show fewer' : `Show all ${plan.queries.length} searches`}
            </button>
          )}
        </div>
      )}

      <p className="m-0 text-muted-foreground">Shall I start the search?</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => onRespond({ decision: 'approved' })}>
          <Icon.Check aria-hidden />
          Approve and search
        </Button>
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() =>
            onRespond({ decision: 'rejected', reason: 'The researcher rejected the plan' })
          }
        >
          Reject
        </Button>
      </div>
    </div>
  )
}
