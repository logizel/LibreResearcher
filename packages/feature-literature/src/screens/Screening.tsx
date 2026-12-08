import {
  Alert,
  Badge,
  Button,
  Card,
  FilterChips,
  featureCall,
  invoke,
  LoadingState,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import type { PaperListAnswer, PaperListRow } from '../types'

const FINISHED = new Set(['succeeded', 'failed', 'cancelled'])
type Filter = 'all' | 'undecided' | 'included' | 'excluded'

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function matches(row: PaperListRow, filter: Filter): boolean {
  if (filter === 'undecided') return row.included === null
  if (filter === 'included') return row.included === true
  if (filter === 'excluded') return row.included === false
  return true
}

const FILTERS: Filter[] = ['all', 'undecided', 'included', 'excluded']

const FILTER_TONES = {
  all: undefined,
  undecided: 'warning',
  included: 'success',
  excluded: 'muted',
} as const

const FILTER_LABELS: Record<Filter, string> = {
  all: 'All',
  undecided: 'Undecided',
  included: 'Included',
  excluded: 'Excluded',
}

/** The screening view. Shows agent suggestions with reasons; you decide include/exclude. */
export function Screening() {
  const { data, error, loading } = useFeatureCall<PaperListAnswer>(
    'literature',
    'papers.list',
    {},
    { topics: ['papers'] },
  )
  const jobs = useJobs()
  const [filter, setFilter] = useState<Filter>('all')
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const screening = jobs.some(
    (job) => job.type === 'literature.screen' && !FINISHED.has(job.status),
  )

  async function run(action: () => Promise<unknown>): Promise<void> {
    setActionError(null)
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setActionError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const decide = (paperId: string, decision: 'include' | 'exclude') =>
    run(() => featureCall('literature', 'papers.decide', { paperId, decision }))

  const askAgent = () =>
    run(() =>
      invoke('jobs:enqueue', { module: 'literature', type: 'literature.screen', input: {} }),
    )

  const shown = data?.papers.filter((row) => matches(row, filter)) ?? []

  return (
    <section className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">Screening</h1>
          <p className="text-text-muted">
            Review agent suggestions and decide which papers to include.
          </p>
        </div>

        <div className="flex items-end gap-2">
          <Button
            disabled={busy || screening}
            variant="primary"
            onClick={askAgent}
            className="flex items-center gap-2"
          >
            Ask the screening agent
          </Button>
          {screening && (
            <span className="flex items-center gap-2 px-3 py-2 rounded-lg bg-primary/10 text-primary text-sm font-medium border border-primary/20">
              The screening agent is running.
            </span>
          )}
        </div>
      </div>

      {(error ?? actionError) && <Alert variant="error">{error ?? actionError}</Alert>}

      <FilterChips
        label="Show papers"
        className="flex flex-wrap gap-2"
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((key) => ({
          key,
          label: FILTER_LABELS[key],
          tone: FILTER_TONES[key],
          count: (data?.papers ?? []).filter((row) =>
            key === 'all'
              ? true
              : key === 'undecided'
                ? row.included === null
                : row.included === (key === 'included'),
          ).length,
        }))}
      />

      {!data &&
        (loading ? (
          <LoadingState label="Loading papers" timer={false} />
        ) : (
          <p className="text-text-muted">No papers yet.</p>
        ))}
      {data && shown.length === 0 && <p className="text-text-muted">No papers in this view.</p>}

      {shown.map((row) => (
        <RecommendationCard key={row.paper.id} row={row} decide={decide} busy={busy} />
      ))}
    </section>
  )
}

/** Recommendation Card — agent suggestion with a confidence meter and actions. */
function RecommendationCard({
  row,
  decide,
  busy,
}: {
  row: NonNullable<PaperListAnswer['papers']>[number]
  decide: (id: string, decision: 'include' | 'exclude') => void
  busy: boolean
}) {
  const stateColor =
    row.included === null
      ? 'bg-surface border-border text-text-muted'
      : row.included
        ? 'bg-green/10 border-green/20 text-green'
        : 'bg-danger/10 border-danger/20 text-danger'

  return (
    <Card className="border-border hover:border-primary/50 transition-colors">
      <div className="p-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Link
                to={`/literature/paper/${row.paper.id}`}
                className="font-semibold text-text hover:text-primary transition-colors"
              >
                {row.paper.title}
              </Link>
              <Badge className={stateColor}>
                {row.included === null ? 'Undecided' : row.included ? 'Included' : 'Excluded'}
              </Badge>
            </div>
            <div className="flex items-center gap-2 text-xs text-text-muted">
              <span>{row.paper.year}</span>
              {row.paper.venue && <span>· {row.paper.venue}</span>}
            </div>
          </div>

          {row.agent && (
            <div className="rounded-lg border border-border bg-surface p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-primary mb-1">
                <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                Agent suggests
              </div>
              <p className="text-sm text-text">
                {row.agent.decision}: {row.agent.reason}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <Badge variant="muted" className="text-xs">
                  Confidence: High
                </Badge>
                <Badge variant="muted" className="text-xs">
                  Reason-based
                </Badge>
              </div>
            </div>
          )}

          {row.researcher && (
            <div className="rounded-lg border border-border bg-surface p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-text-muted mb-1">
                <span className="w-1.5 h-1.5 rounded-full bg-border" />
                You chose
              </div>
              <p className="text-sm text-text">
                {row.researcher.decision}: {row.researcher.reason}
              </p>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            disabled={busy}
            size="sm"
            variant={row.included === true ? 'primary' : 'default'}
            onClick={() => decide(row.paper.id, 'include')}
          >
            Include {row.paper.title}
          </Button>
          <Button
            disabled={busy}
            size="sm"
            variant={row.included === false ? 'danger' : 'default'}
            onClick={() => decide(row.paper.id, 'exclude')}
          >
            Exclude {row.paper.title}
          </Button>
        </div>
      </div>
    </Card>
  )
}
