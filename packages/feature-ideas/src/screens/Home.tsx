import { type GapId, sharedJob } from '@libre/contracts'
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  featureCall,
  Icon,
  invoke,
  PageHeader,
  ProgressBar,
  readProgressData,
  useApprovals,
  useFeatureCall,
  useJobProgress,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import { type IdeasOverview, NOVELTY_LABEL } from '../types'
import { ArgumentMapView } from './ArgumentMapView'
import { Evidence } from './Evidence'

const ACTIVE = new Set(['queued', 'running', 'waiting_approval'])
const KIND_LABEL = {
  empty_cell: 'Empty cell',
  contradiction: 'Contradiction',
  unexplored_future_work: 'Future work nobody did',
} as const

/** The ideas area: gaps from the gap finder, their argument maps, and the researcher's pick. */
export function Home() {
  const { data, error } = useFeatureCall<IdeasOverview>('ideas', 'overview', undefined, {
    topics: ['gaps'],
  })
  const jobs = useJobs()
  const approvals = useApprovals()
  const [actionError, setActionError] = useState<string | null>(null)
  // "Find gaps again" while a choice waits leaves two: the newest one is answered.
  const waiting = approvals
    .filter((a) => a.kind === 'chosen_gap' && a.status === 'pending')
    .sort((a, b) => b.createdAt - a.createdAt)
  const pending = waiting[0]
  const pendingIds = new Set(
    waiting.flatMap(
      (a) => (a.payload as { gaps?: { id: GapId }[] } | undefined)?.gaps?.map((g) => g.id) ?? [],
    ),
  )
  const running = jobs.filter(
    (j) => j.module === 'ideas' && j.status !== 'waiting_approval' && ACTIVE.has(j.status),
  )
  const ideasJobs = jobs.filter((j) => j.module === 'ideas')
  const newest = ideasJobs.at(-1)
  const events = useJobProgress(running[0]?.id)
  const last = events.at(-1)
  const progress = last ? readProgressData(last.data) : {}
  const cells = data?.evidence?.cells
  const noEvidence = cells === 0
  // Only the newest job's failure matters, and "no confirmed cells" is said better by the card.
  const failed =
    newest?.status === 'failed' &&
    newest.error &&
    !(newest.error.includes('no confirmed cells') && cells !== undefined)
      ? newest
      : undefined

  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null)
    try {
      await fn()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
  }

  const choose = (gapId: GapId) =>
    act(async () => {
      if (!pending || !pendingIds.has(gapId)) {
        await featureCall('ideas', 'gaps.choose', { gapId })
        return
      }
      await invoke('approvals:respond', { id: pending.id, decision: 'approved', value: { gapId } })
      // The older choices are answered too, so none waits in the Inbox for ever.
      for (const older of waiting.slice(1)) {
        await invoke('approvals:respond', {
          id: older.id,
          decision: 'rejected',
          reason: 'A gap was chosen from a newer search for gaps.',
        })
      }
    })

  const gaps = data?.gaps ?? []
  const debateFor = new Map((data?.debates ?? []).map((d) => [d.map.gapId, d]))

  return (
    <section className="idea-home flex flex-col gap-6">
      <PageHeader
        eyebrow="Ideas"
        title="Ideas"
        description="Gaps in the confirmed evidence table, argued for and against by several agents. You pick the one to work on."
        actions={
          <Button
            variant="primary"
            disabled={running.length > 0 || noEvidence}
            onClick={() => act(() => invoke('jobs:enqueue', sharedJob('ideas.findGaps', {})))}
          >
            <Icon.Lightbulb aria-hidden />
            {running.length > 0 ? 'Working…' : gaps.length ? 'Find gaps again' : 'Find gaps'}
          </Button>
        }
      />

      {data?.evidence && !noEvidence && (
        <p className="-mt-2 text-sm text-muted-foreground">
          Reads {data.evidence.cells} confirmed evidence cells from {data.evidence.papers}{' '}
          {data.evidence.papers === 1 ? 'paper' : 'papers'}.{' '}
          <Link className="text-foreground underline underline-offset-4" to="/literature/evidence">
            Open the evidence table
          </Link>
        </p>
      )}

      {error && <Alert variant="error">{error}</Alert>}
      {actionError && <Alert variant="error">{actionError}</Alert>}
      {failed && running.length === 0 && (
        <Alert variant="error">The last ideas job failed: {failed.error}</Alert>
      )}

      {noEvidence && running.length === 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-center">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted">
            <Icon.Table2 className="size-[18px]" aria-hidden />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="m-0 font-medium">First, confirm the evidence table</p>
            <p className="m-0 text-sm text-muted-foreground">
              Gaps come from what the included papers used and found. The evidence table has no
              confirmed cells yet: extract them from your papers and confirm the ones you agree
              with.
            </p>
          </div>
          <Link
            to="/literature/evidence"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Open the evidence table
            <Icon.ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      )}

      {running.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Icon.Loader2 aria-hidden className="size-4 animate-spin text-primary" />
            <span className="min-w-0 truncate">
              {last?.message ?? 'The gap finder is reading the evidence table'}
            </span>
          </div>
          {progress.done !== undefined && progress.total !== undefined && (
            <ProgressBar done={progress.done} total={progress.total} label="Progress" />
          )}
        </div>
      )}
      {pending && (
        <Alert variant="info">The debate is done. Choose the gap to work on below.</Alert>
      )}

      {gaps.length === 0 ? (
        !noEvidence &&
        running.length === 0 && (
          <EmptyState
            icon={<Icon.Lightbulb />}
            title="No gaps yet"
            className="rounded-xl border border-dashed border-border"
          >
            Press Find gaps. Several models look for empty cells, contradictions and future work
            nobody did, then debate each gap.
          </EmptyState>
        )
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Gaps">
          {gaps.map((gap) => {
            const chosen = data?.chosenGapId === gap.id
            const debate = debateFor.get(gap.id)
            return (
              <li key={gap.id}>
                <Card className={chosen ? 'border-primary' : ''}>
                  <div className="flex flex-col gap-2 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="muted">{KIND_LABEL[gap.kind]}</Badge>
                      {gap.score !== null && (
                        <span className="text-xs text-muted-foreground">
                          Peer review {gap.score.toFixed(1)} of 5 ({gap.reviews.length} review
                          {gap.reviews.length === 1 ? '' : 's'})
                        </span>
                      )}
                      {debate?.novelty && (
                        <Badge variant={NOVELTY_LABEL[debate.novelty.verdict].tone}>
                          {NOVELTY_LABEL[debate.novelty.verdict].text}
                        </Badge>
                      )}
                      {chosen && <Badge>Chosen</Badge>}
                    </div>
                    <p className="text-sm">{gap.description}</p>
                    <Evidence ids={gap.evidence} passages={data?.passages ?? {}} />
                    {debate ? (
                      <ArgumentMapView
                        map={debate.map}
                        priorWork={debate.priorWork}
                        novelty={debate.novelty}
                        passages={data?.passages ?? {}}
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">Not debated.</p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {!chosen && (
                        <Button size="sm" onClick={() => void choose(gap.id)}>
                          Choose this gap
                        </Button>
                      )}
                      {chosen && (
                        <>
                          <Button
                            size="sm"
                            onClick={() =>
                              act(() =>
                                invoke(
                                  'jobs:enqueue',
                                  sharedJob('experiments.experiment', { gapId: gap.id }),
                                ),
                              )
                            }
                          >
                            Run experiments
                          </Button>
                          <Button
                            size="sm"
                            onClick={() =>
                              act(() =>
                                invoke(
                                  'jobs:enqueue',
                                  sharedJob('writing.draft', { gapId: gap.id }),
                                ),
                              )
                            }
                          >
                            Draft the paper
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </Card>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
