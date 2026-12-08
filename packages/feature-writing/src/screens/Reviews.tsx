import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  invoke,
  PageHeader,
  useApprovals,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useEffect, useState } from 'react'
import { lastFailed } from './lastFailed'
import { WritingTabs } from './WritingTabs'
import './writing.css'

interface ReviewPoint {
  id: string
  text: string
  sendTo: 'research' | 'experiment' | 'drafting'
  query?: string
  status: 'open' | 'sent' | 'dismissed'
}

interface ReviewRow {
  id: string
  jobId: string
  reviewer: string
  isAreaChair: boolean
  summary: string
  points: ReviewPoint[]
}

const SEND_LABEL = {
  research: 'More research',
  experiment: 'New experiment',
  drafting: 'Redraft',
} as const

const ACTIVE = new Set(['queued', 'running'])

/** Mock peer reviews of the draft, and the researcher's pick of which points to act on. */
export function Reviews() {
  const { data, error } = useFeatureCall<{ jobId: string | null; reviews: ReviewRow[] }>(
    'writing',
    'reviews.list',
    undefined,
    { topics: ['reviews'] },
  )
  const jobs = useJobs()
  const approvals = useApprovals()
  const pending = approvals.find(
    (a) =>
      a.status === 'pending' && a.kind === 'generic' && a.key === 'act' && a.jobId === data?.jobId,
  )
  const suggested = (pending?.payload as { pointIds?: string[] } | undefined)?.pointIds
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [actionError, setActionError] = useState<string | null>(null)
  const running = jobs.some((j) => j.type === 'writing.review' && ACTIVE.has(j.status))
  const failed = lastFailed(jobs, 'writing.review')

  // Start from the area chair's points.
  useEffect(() => {
    if (suggested) setPicked(new Set(suggested))
  }, [suggested])

  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null)
    try {
      await fn()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
  }
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const reviews = data?.reviews ?? []
  return (
    <section className="wr-reviews flex flex-col gap-4">
      <WritingTabs />
      <PageHeader
        eyebrow="Manuscript"
        title="Mock reviews"
        description="Several reviewer agents read the draft against the venue's criteria; an area chair writes the meta-review. You choose which points go back to research, experiments or drafting."
        actions={
          <Button
            variant="primary"
            disabled={running || Boolean(pending)}
            onClick={() =>
              act(() =>
                invoke('jobs:enqueue', { module: 'writing', type: 'writing.review', input: {} }),
              )
            }
          >
            <Icon.ListChecks aria-hidden />
            {running ? 'Reviewing…' : reviews.length ? 'Review again' : 'Review the draft'}
          </Button>
        }
      />

      {error && <Alert variant="error">{error}</Alert>}
      {actionError && <Alert variant="error">{actionError}</Alert>}
      {failed?.error && !running && (
        <Alert variant="error">The last review failed: {failed.error}</Alert>
      )}

      {reviews.length === 0 ? (
        <EmptyState
          className="rounded-xl border border-dashed border-border"
          icon={<Icon.ListChecks aria-hidden className="size-5" />}
          title={running ? 'The reviewers are reading the draft' : 'No reviews yet'}
        >
          {running
            ? 'Each reviewer writes a report, then the area chair sums them up. This takes a few minutes.'
            : 'Draft the paper first, then press Review the draft.'}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Reviews">
          {reviews.map((r) => (
            <li key={r.id}>
              <Card className={r.isAreaChair ? 'border-primary' : ''}>
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">{r.reviewer}</h2>
                    {r.isAreaChair && <Badge>Meta-review</Badge>}
                  </div>
                  <p className="text-sm">{r.summary}</p>
                  <ul className="flex flex-col gap-1.5">
                    {r.points.map((p) => (
                      <li key={p.id} className="wr-check-row">
                        {pending ? (
                          <input
                            type="checkbox"
                            aria-label={`Act on: ${p.text}`}
                            checked={picked.has(p.id)}
                            onChange={() => toggle(p.id)}
                          />
                        ) : (
                          <Badge variant="muted">
                            {p.status === 'sent'
                              ? 'Sent'
                              : p.status === 'dismissed'
                                ? 'Left'
                                : 'Open'}
                          </Badge>
                        )}
                        <span className="flex-1">{p.text}</span>
                        <Badge variant="muted">{SEND_LABEL[p.sendTo]}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {pending && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            onClick={() =>
              act(() =>
                invoke('approvals:respond', {
                  id: pending.id,
                  decision: 'approved',
                  value: { pointIds: [...picked] },
                }),
              )
            }
          >
            Act on {picked.size} point{picked.size === 1 ? '' : 's'}
          </Button>
          <Button
            onClick={() =>
              act(() =>
                invoke('approvals:respond', {
                  id: pending.id,
                  decision: 'rejected',
                  reason: 'None chosen',
                }),
              )
            }
          >
            Act on none
          </Button>
        </div>
      )}
    </section>
  )
}
