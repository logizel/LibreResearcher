import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  FilterChips,
  featureCall,
  invoke,
  LoadingState,
  ProgressLog,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { PaperListAnswer } from '../types'

const FINISHED = new Set(['succeeded', 'failed', 'cancelled'])

interface ProgressLine {
  jobId: string
  message: string
}

/** Live progress messages of the literature jobs, newest last. */
function useLiteratureProgress(): ProgressLine[] {
  const [lines, setLines] = useState<ProgressLine[]>([])
  useEffect(
    () =>
      window.libre.on('jobs:progress', ({ jobId, message }) =>
        setLines((old) => [...old.slice(-12), { jobId, message }]),
      ),
    [],
  )
  return lines
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Filter chips — status chips that reorganize live data (Beautiful UI Filter Table pattern). */
type PaperFilter = 'all' | 'undecided' | 'included' | 'excluded'

const FILTERS: PaperFilter[] = ['all', 'undecided', 'included', 'excluded']

const FILTER_TONES = {
  all: undefined,
  undecided: 'warning',
  included: 'success',
  excluded: 'muted',
} as const

const FILTER_LABELS: Record<PaperFilter, string> = {
  all: 'All',
  undecided: 'Undecided',
  included: 'Included',
  excluded: 'Excluded',
}

/** The paper list. Shows sources, PDF state, and decisions. Starts jobs. */
export function Papers() {
  const { data, error, loading } = useFeatureCall<PaperListAnswer>(
    'literature',
    'papers.list',
    {},
    { topics: ['papers'] },
  )
  const jobs = useJobs()
  const progress = useLiteratureProgress()
  const [filter, setFilter] = useState<PaperFilter>('all')
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const active = jobs.filter(
    (job) => job.type.startsWith('literature.') && !FINISHED.has(job.status),
  )

  const papers = data?.papers ?? []
  const stats = {
    total: papers.length,
    included: papers.filter((r) => r.included === true).length,
    excluded: papers.filter((r) => r.included === false).length,
    pdfOk: papers.filter((r) => r.pdfStatus === 'ok').length,
  }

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

  const enqueue = (type: string, input: unknown) =>
    run(() => invoke('jobs:enqueue', { module: 'literature', type, input }))

  const planSearch = async () => {
    const project = await invoke('project:current')
    if (!project) {
      setActionError('Open a project first.')
      return
    }
    await enqueue('literature.plan', {
      topic: project.topic,
      venue: project.venue,
      yearFrom: project.yearFrom,
      yearTo: project.yearTo,
    })
  }

  const decide = (paperId: string, decision: 'include' | 'exclude') =>
    run(() => featureCall('literature', 'papers.decide', { paperId, decision }))

  const shown = papers.filter((row) => {
    if (filter === 'undecided') return row.included === null
    if (filter === 'included') return row.included === true
    if (filter === 'excluded') return row.included === false
    return true
  })

  return (
    <section className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">Papers</h1>
          <p className="text-text-muted">Search, collect, and decide which papers to keep.</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy}
            variant="primary"
            onClick={planSearch}
            className="flex items-center gap-2"
          >
            Plan search
          </Button>
          <Button
            disabled={busy}
            onClick={() => enqueue('literature.process', {})}
            className="flex items-center gap-2"
          >
            Process PDFs
          </Button>
          <Button
            disabled={busy}
            onClick={() => enqueue('literature.screen', {})}
            className="flex items-center gap-2"
          >
            Screen papers
          </Button>
        </div>
      </div>

      {stats.total > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard label="Papers" value={stats.total} />
          <StatCard label="Included" value={stats.included} variant="primary" />
          <StatCard label="Excluded" value={stats.excluded} variant="danger" />
          <StatCard label="PDFs ready" value={stats.pdfOk} />
        </div>
      )}

      {(error ?? actionError) && <Alert variant="error">{error ?? actionError}</Alert>}

      {active.length > 0 && (
        <Card className="border-primary/50">
          <div className="flex items-center gap-2 p-3 border-b border-border">
            <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
            <span className="font-medium text-text">
              Running: {active.map((j) => j.type).join(', ')}
            </span>
          </div>
          <div className="p-3">
            <ProgressLog events={progress} />
          </div>
        </Card>
      )}

      {!data &&
        (loading ? (
          <LoadingState label="Loading papers" timer={false} />
        ) : (
          <p className="text-text-muted">No papers yet.</p>
        ))}
      {data && data.papers.length === 0 && (
        <p className="text-text-muted">No papers yet. Plan a search first.</p>
      )}

      {data && data.searchLog.length > 0 && (
        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold text-text">Search log</h2>
          </CardHeader>
          <CardBody>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="text-text-muted border-b border-border">
                    <th className="text-left pb-2">Source</th>
                    <th className="text-left pb-2">Query</th>
                    <th className="text-left pb-2">Results</th>
                  </tr>
                </thead>
                <tbody>
                  {data.searchLog.map((entry, i) => (
                    // Search log rows are append-only and have no id.
                    // biome-ignore lint/suspicious/noArrayIndexKey: append-only log
                    <tr key={i} className="border-b border-border last:border-0">
                      <td className="py-3">{entry.source}</td>
                      <td className="py-3">{entry.query}</td>
                      <td className="py-3">{entry.resultCount} results</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      <FilterChips
        label="Show papers"
        className="flex flex-wrap gap-2 mb-4"
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((key) => ({
          key,
          label: FILTER_LABELS[key],
          tone: FILTER_TONES[key],
          count: papers.filter((row) =>
            key === 'all'
              ? true
              : key === 'undecided'
                ? row.included === null
                : row.included === (key === 'included'),
          ).length,
        }))}
      />

      {shown.length === 0 && data && <p className="text-text-muted">No papers in this view.</p>}

      <div className="space-y-3">
        {shown.map((row) => (
          <PaperRow key={row.paper.id} row={row} decide={decide} busy={busy} />
        ))}
      </div>
    </section>
  )
}

function StatCard({
  label,
  value,
  variant,
}: {
  label: string
  value: number
  variant?: 'primary' | 'danger'
}) {
  return (
    <Card>
      <div className="p-4">
        <div className="text-text-muted text-sm">{label}</div>
        <div
          className={`text-2xl font-bold mt-1 ${variant === 'primary' ? 'text-primary' : variant === 'danger' ? 'text-danger' : 'text-text'}`}
        >
          {value}
        </div>
      </div>
    </Card>
  )
}

function PaperRow({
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

  const pdfColor =
    row.pdfStatus === 'ok'
      ? 'bg-green/10 border-green/20 text-green'
      : row.pdfStatus === 'failed'
        ? 'bg-danger/10 border-danger/20 text-danger'
        : 'bg-surface border-border text-text-muted'

  return (
    <Card className="border-border hover:border-primary/50 transition-colors">
      <div className="p-4">
        <Link
          to={`/literature/paper/${row.paper.id}`}
          aria-label={row.paper.title}
          className="block"
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="font-semibold text-text hover:text-primary transition-colors">
                {row.paper.title}
              </h3>
              <div className="flex items-center gap-2 text-xs text-text-muted">
                <span>{row.paper.year}</span>
                {row.paper.venue && <span>· {row.paper.venue}</span>}
              </div>
              {row.pdfStatus === 'failed' && row.pdfError && (
                <p className="text-xs text-danger">{row.pdfError}</p>
              )}
              <div className="flex items-center gap-2 text-xs text-text-muted mt-1">
                {row.paper.sources.map((s) => (
                  <Badge key={s} variant="muted">
                    {s}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge className={stateColor}>
                {row.included === null ? 'Undecided' : row.included ? 'Included' : 'Excluded'}
              </Badge>
              <Badge className={pdfColor}>{row.pdfStatus ?? 'No PDF'}</Badge>
            </div>
          </div>
        </Link>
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
