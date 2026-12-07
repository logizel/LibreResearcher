import { type GapId, sharedJob } from '@libre/contracts'
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  featureCall,
  invoke,
  useApprovals,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import type { IdeasOverview } from '../types'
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
  const pending = approvals.find((a) => a.kind === 'chosen_gap' && a.status === 'pending')
  const pendingIds = new Set(
    ((pending?.payload as { gaps?: { id: GapId }[] } | undefined)?.gaps ?? []).map((g) => g.id),
  )
  const running = jobs.filter(
    (j) => j.module === 'ideas' && j.status !== 'waiting_approval' && ACTIVE.has(j.status),
  )
  const failed = jobs.find((j) => j.module === 'ideas' && j.status === 'failed')

  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null)
    try {
      await fn()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
  }

  const choose = (gapId: GapId) =>
    act(() =>
      pending && pendingIds.has(gapId)
        ? invoke('approvals:respond', { id: pending.id, decision: 'approved', value: { gapId } })
        : featureCall('ideas', 'gaps.choose', { gapId }),
    )

  const gaps = data?.gaps ?? []
  const debateFor = new Map((data?.debates ?? []).map((d) => [d.map.gapId, d]))

  return (
    <section className="idea-home flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Ideas</h1>
          <p className="text-sm text-muted-foreground">
            Gaps in the confirmed evidence table, argued for and against. You pick one.
          </p>
        </div>
        <Button
          variant="primary"
          disabled={running.length > 0}
          onClick={() => act(() => invoke('jobs:enqueue', sharedJob('ideas.findGaps', {})))}
        >
          {running.length > 0 ? 'Working…' : gaps.length ? 'Find gaps again' : 'Find gaps'}
        </Button>
      </header>

      {error && <Alert variant="error">{error}</Alert>}
      {actionError && <Alert variant="error">{actionError}</Alert>}
      {failed?.error && running.length === 0 && (
        <Alert variant="error">The last ideas job failed: {failed.error}</Alert>
      )}
      {pending && (
        <Alert variant="info">The debate is done. Choose the gap to work on below.</Alert>
      )}

      {gaps.length === 0 ? (
        <EmptyState title="No gaps yet">
          Confirm the evidence table, then press Find gaps.
        </EmptyState>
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
                          Peer review {gap.score.toFixed(1)} of 5 ({gap.reviews.length} reviews)
                        </span>
                      )}
                      {chosen && <Badge>Chosen</Badge>}
                    </div>
                    <p className="text-sm">{gap.description}</p>
                    <Evidence ids={gap.evidence} passages={data?.passages ?? {}} />
                    {debate ? (
                      <ArgumentMapView
                        map={debate.map}
                        priorWork={debate.priorWork}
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
