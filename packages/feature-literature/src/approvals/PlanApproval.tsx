import type { ApprovalViewProps } from '@libre/contracts'
import { Button, cn, Icon, Input } from '@libre/ui'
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

interface DraftPlan {
  brief: { summary: string; inclusionCriteria: string[]; exclusionCriteria: string[] }
  subQuestions: { id: string; text: string }[]
  queries: { subQuestionId: string; text: string; synonyms: string[] }[]
}

/** The plan as the editor changes it. Keeps every field the planner sent that the editor ignores. */
function draftOf(payload: unknown): DraftPlan & Record<string, unknown> {
  const p = isRecord(payload) ? payload : {}
  const brief = isRecord(p.brief) ? p.brief : {}
  return {
    ...p,
    brief: {
      ...brief,
      summary: typeof brief.summary === 'string' ? brief.summary : '',
      inclusionCriteria: strings(brief.inclusionCriteria),
      exclusionCriteria: strings(brief.exclusionCriteria),
    },
    subQuestions: (Array.isArray(p.subQuestions) ? p.subQuestions : []).flatMap((q) =>
      isRecord(q) && typeof q.id === 'string' && typeof q.text === 'string'
        ? [{ id: q.id, text: q.text }]
        : [],
    ),
    queries: (Array.isArray(p.queries) ? p.queries : []).flatMap((q) =>
      isRecord(q) && typeof q.text === 'string'
        ? [
            {
              subQuestionId: typeof q.subQuestionId === 'string' ? q.subQuestionId : '',
              text: q.text,
              synonyms: strings(q.synonyms),
            },
          ]
        : [],
    ),
  }
}

/** A list the researcher can shorten or add to, one line per item. */
function EditableList({
  label,
  items,
  onChange,
  placeholder,
  tone = 'default',
}: {
  label: string
  items: string[]
  onChange: (items: string[]) => void
  placeholder: string
  tone?: 'default' | 'success'
}) {
  const [adding, setAdding] = useState('')
  const add = () => {
    const text = adding.trim()
    if (!text) return
    onChange([...items, text])
    setAdding('')
  }
  return (
    <div
      className={cn(
        'flex flex-col gap-1.5 rounded-lg border px-3 py-2',
        tone === 'success' ? 'border-success/25 bg-success/5' : 'border-border bg-muted/40',
      )}
    >
      <p
        className={cn(
          'm-0 text-xs font-medium',
          tone === 'success' ? 'text-success' : 'text-muted-foreground',
        )}
      >
        {label}
      </p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {items.map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items may repeat; order is the identity
          <li key={i} className="group flex items-start gap-2 text-[13px]">
            <span className="min-w-0 flex-1 break-words">{item}</span>
            <button
              type="button"
              aria-label={`Remove "${item}"`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              <Icon.X className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <Input
          aria-label={`Add to: ${label}`}
          value={adding}
          placeholder={placeholder}
          onChange={(e) => setAdding(e.target.value)}
          className="h-7 bg-background text-[13px]"
        />
        <Button type="submit" size="sm" variant="ghost-muted" disabled={!adding.trim()}>
          Add
        </Button>
      </form>
    </div>
  )
}

/**
 * `plan` in the Assistant, the Inbox and the activity panel: the planner explains its plan in
 * plain sentences, then the researcher approves it, which starts the search, edits it in place
 * (criteria and searches), or rejects it.
 */
export function PlanApproval({ approval, onRespond }: ApprovalViewProps) {
  const plan = readPlan(approval.payload)
  const [allQueries, setAllQueries] = useState(false)
  const [draft, setDraft] = useState<ReturnType<typeof draftOf> | null>(null)
  const shownQueries = allQueries ? plan.queries : plan.queries.slice(0, 3)

  if (draft) {
    const original = JSON.stringify(draftOf(approval.payload))
    const changed = JSON.stringify(draft) !== original
    const setBrief = (part: Partial<DraftPlan['brief']>) =>
      setDraft({ ...draft, brief: { ...draft.brief, ...part } })
    return (
      <div className="flex flex-col gap-3 text-sm leading-relaxed">
        <p className="m-0">
          Change the plan as you like. Remove what does not fit, add what is missing, then approve.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <EditableList
            label="I will keep papers that"
            tone="success"
            items={draft.brief.inclusionCriteria}
            onChange={(inclusionCriteria) => setBrief({ inclusionCriteria })}
            placeholder="Add a reason to keep a paper"
          />
          <EditableList
            label="I will leave out papers that"
            items={draft.brief.exclusionCriteria}
            onChange={(exclusionCriteria) => setBrief({ exclusionCriteria })}
            placeholder="Add a reason to leave a paper out"
          />
        </div>
        {draft.subQuestions.map((q) => (
          <EditableList
            key={q.id}
            label={`Searches for: ${q.text}`}
            items={draft.queries.filter((x) => x.subQuestionId === q.id).map((x) => x.text)}
            onChange={(texts) => {
              const others = draft.queries.filter((x) => x.subQuestionId !== q.id)
              const mine = texts.map((text) => ({
                subQuestionId: q.id,
                text,
                synonyms:
                  draft.queries.find((x) => x.subQuestionId === q.id && x.text === text)
                    ?.synonyms ?? [],
              }))
              setDraft({ ...draft, queries: [...others, ...mine] })
            }}
            placeholder="Add a search, such as: multilingual dense retrieval"
          />
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={draft.queries.length === 0}
            onClick={() =>
              onRespond(changed ? { decision: 'edited', value: draft } : { decision: 'approved' })
            }
          >
            <Icon.Check aria-hidden />
            {changed ? 'Approve my changes and search' : 'Approve and search'}
          </Button>
          <Button size="sm" variant="ghost-muted" onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
        {draft.queries.length === 0 && (
          <p className="m-0 text-xs text-destructive">Keep at least one search.</p>
        )}
      </div>
    )
  }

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
        <Button size="sm" onClick={() => setDraft(draftOf(approval.payload))}>
          <Icon.Pencil aria-hidden />
          Edit the plan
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
