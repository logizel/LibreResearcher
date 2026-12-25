import type { ApprovalViewProps } from '@libre/contracts'
import { Button, cn, Icon, useFeatureCall } from '@libre/ui'
import { useState } from 'react'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

interface Decision {
  paperId: string
  decision: 'include' | 'exclude'
  reason: string
}

/** What `literature.screen` sends with `screened_papers`, read with care: a model wrote it. */
export function readScreening(payload: unknown): {
  decisions: Decision[]
  evidence: Record<string, unknown>[]
} {
  const p = isRecord(payload) ? payload : {}
  const decisions = (Array.isArray(p.decisions) ? p.decisions : []).flatMap((d): Decision[] => {
    if (!isRecord(d) || typeof d.paperId !== 'string') return []
    if (d.decision !== 'include' && d.decision !== 'exclude') return []
    return [
      {
        paperId: d.paperId,
        decision: d.decision,
        reason: typeof d.reason === 'string' ? d.reason : '',
      },
    ]
  })
  const evidence = (Array.isArray(p.evidence) ? p.evidence : []).filter(isRecord)
  return { decisions, evidence }
}

const SHOWN = 5

/**
 * `screened_papers` in the Assistant, the Inbox and the activity panel: the screening agent says
 * what it suggests in sentences, lists the papers with reasons, and lets the researcher flip any
 * decision before approving. Approving waits until every row of both lists has been shown. A flipped decision is sent as an edit.
 */
export function ScreeningApproval({ approval, onRespond, open }: ApprovalViewProps) {
  const { decisions, evidence } = readScreening(approval.payload)
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set())
  const [show, setShow] = useState<'include' | 'exclude' | null>('include')
  const [all, setAll] = useState(false)
  // The lists whose every row has been on the screen. Approving waits for both.
  const [seen, setSeen] = useState<Set<'include' | 'exclude'>>(() => new Set())
  const titles = useFeatureCall<Record<string, { title: string; year: number }>>(
    'literature',
    'papers.titles',
    { ids: decisions.map((d) => d.paperId) },
    { topics: ['papers'] },
  )

  const current = decisions.map((d) =>
    flipped.has(d.paperId)
      ? { ...d, decision: d.decision === 'include' ? ('exclude' as const) : ('include' as const) }
      : d,
  )
  const included = current.filter((d) => d.decision === 'include')
  const excluded = current.filter((d) => d.decision === 'exclude')
  const evidencePapers = new Set(evidence.map((c) => c.paperId)).size
  const list = show === 'include' ? included : show === 'exclude' ? excluded : []
  const visible = all ? list : list.slice(0, SHOWN)
  const read = (key: 'include' | 'exclude', count: number) =>
    count === 0 || seen.has(key) || (show === key && (all || count <= SHOWN))
  const ready = read('include', included.length) && read('exclude', excluded.length)
  /** Remembers the open list before another one takes its place. */
  const remember = () => {
    if (show && visible.length === list.length) setSeen((s) => new Set(s).add(show))
  }

  const flip = (id: string) =>
    setFlipped((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const approve = () => {
    if (flipped.size === 0) {
      onRespond({ decision: 'approved' })
      return
    }
    const p = isRecord(approval.payload) ? approval.payload : {}
    const raw = Array.isArray(p.decisions) ? p.decisions : []
    onRespond({
      decision: 'edited',
      value: {
        ...p,
        decisions: raw.map((d) =>
          isRecord(d) && typeof d.paperId === 'string' && flipped.has(d.paperId)
            ? {
                ...d,
                decision: d.decision === 'include' ? 'exclude' : 'include',
                reason: 'Changed by the researcher',
              }
            : d,
        ),
      },
    })
  }

  if (decisions.length === 0) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p className="m-0">I screened the papers but have no decision to suggest.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="primary" onClick={() => onRespond({ decision: 'approved' })}>
            OK
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed">
      <p className="m-0">
        I screened {decisions.length} papers for this review. I suggest including{' '}
        <strong className="font-semibold">{included.length}</strong> and excluding{' '}
        <strong className="font-semibold">{excluded.length}</strong>.
        {evidence.length > 0 && (
          <>
            {' '}
            I also filled {evidence.length} evidence cells from {evidencePapers}{' '}
            {evidencePapers === 1 ? 'paper' : 'papers'}, each citing a passage.
          </>
        )}
      </p>

      <div className="flex gap-1" role="tablist" aria-label="Suggested decisions">
        {(['include', 'exclude'] as const).map((key) => {
          const count = key === 'include' ? included.length : excluded.length
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={show === key}
              onClick={() => {
                remember()
                setShow(show === key ? null : key)
                setAll(false)
              }}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
                show === key
                  ? 'border-foreground/20 bg-muted text-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {key === 'include' ? 'To include' : 'To exclude'} {count}
            </button>
          )
        })}
      </div>

      {show && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {visible.map((d) => {
            const paper = titles.data?.[d.paperId]
            const changed = flipped.has(d.paperId)
            return (
              <li
                key={d.paperId}
                className="flex items-start gap-2 rounded-lg bg-muted/40 px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="m-0 line-clamp-2 text-[13px] font-medium leading-snug">
                    {paper ? paper.title : 'Loading the title…'}
                    {paper?.year ? (
                      <span className="font-normal text-muted-foreground"> · {paper.year}</span>
                    ) : null}
                  </p>
                  {d.reason && !changed && (
                    <p className="m-0 mt-0.5 text-xs text-muted-foreground">{d.reason}</p>
                  )}
                  {changed && (
                    <p className="m-0 mt-0.5 text-xs text-warning-text">
                      You changed this to {d.decision}.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => flip(d.paperId)}
                  aria-label={`${d.decision === 'include' ? 'Exclude' : 'Include'} ${paper?.title ?? d.paperId} instead`}
                  className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                >
                  {d.decision === 'include' ? 'Exclude' : 'Include'} instead
                </button>
              </li>
            )
          })}
          {list.length > SHOWN && (
            <li>
              <button
                type="button"
                onClick={() => {
                  remember()
                  setAll(!all)
                }}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {all ? 'Show fewer' : `Show all ${list.length}`}
              </button>
            </li>
          )}
        </ul>
      )}

      <p className="m-0 text-muted-foreground">
        Approving applies these decisions.
        {evidence.length > 0
          ? ' The evidence cells stay suggestions until you confirm them on the Evidence screen.'
          : ''}{' '}
        You can change any paper later on the Screening screen.
      </p>
      {!ready && (
        <p className="m-0 text-xs text-warning-text">
          Look through both lists in full before you approve. The paper's methodology says that a
          researcher reviewed these decisions.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={approve} disabled={!ready}>
          <Icon.Check aria-hidden />
          {flipped.size > 0
            ? `Approve with ${flipped.size} ${flipped.size === 1 ? 'change' : 'changes'}`
            : `Approve ${included.length} includes`}
        </Button>
        {open && (
          <Button size="sm" variant="ghost-muted" onClick={() => open('/literature/screening')}>
            Open screening
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() =>
            onRespond({ decision: 'rejected', reason: 'The researcher rejected the screening' })
          }
        >
          Reject
        </Button>
      </div>
    </div>
  )
}
