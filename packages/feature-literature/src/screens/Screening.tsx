import type { Job } from '@libre/contracts'
import {
  Alert,
  Button,
  cn,
  EmptyState,
  FilterChips,
  featureCall,
  Icon,
  Input,
  invoke,
  LoadingState,
  PageHeader,
  ProgressBar,
  readProgressData,
  useFeatureCall,
  useJobProgress,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import type { PaperListAnswer, PaperListRow } from '../types'

const LIVE = new Set<Job['status']>(['queued', 'running'])
const PAGE = 30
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
    { topics: ['papers', 'screening'] },
  )
  const jobs = useJobs()
  const job = jobs.findLast((j) => j.type === 'literature.screen')
  const screening = job !== undefined && LIVE.has(job.status)
  const events = useJobProgress(screening ? job?.id : undefined)
  const last = events.at(-1)
  const progress = last ? readProgressData(last.data) : {}
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function run(key: string, action: () => Promise<unknown>): Promise<void> {
    setActionError(null)
    setBusy(key)
    try {
      await action()
    } catch (e) {
      setActionError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  const decide = (paperId: string, decision: 'include' | 'exclude') =>
    run(paperId, () => featureCall('literature', 'papers.decide', { paperId, decision }))

  const askAgent = () =>
    run('agent', () =>
      invoke('jobs:enqueue', { module: 'literature', type: 'literature.screen', input: {} }),
    )

  const rows = data?.papers ?? []
  const undecided = rows.filter((row) => row.included === null).length
  const needle = query.trim().toLowerCase()
  const filtered = rows.filter(
    (row) => matches(row, filter) && (!needle || row.paper.title.toLowerCase().includes(needle)),
  )

  return (
    <section className="lit-screening flex flex-col gap-6">
      <PageHeader
        eyebrow="Literature"
        title="Screening"
        description="The screening agent suggests include or exclude, with a reason. You make the call."
        actions={
          <Button
            disabled={busy !== null || screening || undecided === 0}
            variant="primary"
            onClick={askAgent}
            title="The screening agent suggests include or exclude for every undecided paper"
          >
            <Icon.ListChecks aria-hidden />
            Screen papers
          </Button>
        }
      />

      {(error ?? actionError) && <Alert variant="error">{error ?? actionError}</Alert>}

      {screening && (
        <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Icon.Loader2 aria-hidden className="size-4 animate-spin text-primary" />
            <span className="min-w-0 truncate">
              {last?.message ?? 'The screening agent is running.'}
            </span>
            {progress.done !== undefined && progress.total !== undefined && (
              <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                {progress.done} of {progress.total}
              </span>
            )}
          </div>
          {progress.done !== undefined && progress.total !== undefined && (
            <ProgressBar done={progress.done} total={progress.total} label="Screening progress" />
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChips
          label="Show papers"
          className="flex flex-wrap gap-2"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setShown(PAGE)
          }}
          options={FILTERS.map((key) => ({
            key,
            label: FILTER_LABELS[key],
            tone: FILTER_TONES[key],
            count: rows.filter((row) => matches(row, key)).length,
          }))}
        />
        <div className="relative w-full sm:w-64">
          <Icon.Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Find a paper by title"
            placeholder="Find by title"
            className="pl-8"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setShown(PAGE)
            }}
          />
        </div>
      </div>

      {!data && loading && <LoadingState label="Loading papers" timer={false} />}
      {data && rows.length === 0 && (
        <EmptyState
          icon={<Icon.FileText />}
          title="No papers yet"
          className="rounded-xl border border-dashed border-border"
        >
          Start a search from the Assistant, then screen the papers here.
        </EmptyState>
      )}
      {data && rows.length > 0 && filtered.length === 0 && (
        <p className="text-sm text-muted-foreground">No papers in this view.</p>
      )}

      <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Papers to screen">
        {filtered.slice(0, shown).map((row) => (
          <ScreeningCard
            key={row.paper.id}
            row={row}
            decide={decide}
            busy={busy === row.paper.id}
          />
        ))}
      </ul>
      {filtered.length > shown && (
        <div className="flex justify-center">
          <Button variant="ghost-muted" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length - shown}
          </Button>
        </div>
      )}
    </section>
  )
}

const STATUS = {
  undecided: { text: 'Undecided', className: 'border-border text-muted-foreground' },
  included: { text: 'Included', className: 'border-success/30 bg-success/10 text-success' },
  excluded: {
    text: 'Excluded',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
}

/** One paper: the agent's suggestion and your decision side by side, with the two choices. */
function ScreeningCard({
  row,
  decide,
  busy,
}: {
  row: PaperListRow
  decide: (id: string, decision: 'include' | 'exclude') => void
  busy: boolean
}) {
  const status =
    row.included === null ? STATUS.undecided : row.included ? STATUS.included : STATUS.excluded
  const authors = row.paper.authors
  const meta = [
    authors.length > 0
      ? `${authors.slice(0, 2).join(', ')}${authors.length > 2 ? ' et al.' : ''}`
      : null,
    row.paper.year,
    row.paper.venue,
  ].filter(Boolean)

  return (
    <li className="rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/20">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link
            to={`/literature/paper/${row.paper.id}`}
            className="line-clamp-2 font-medium leading-snug text-foreground hover:underline hover:underline-offset-4"
          >
            {row.paper.title}
          </Link>
          {meta.length > 0 && (
            <p className="m-0 mt-1 truncate text-xs text-muted-foreground">{meta.join(' · ')}</p>
          )}
        </div>
        <span
          className={cn(
            'inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-xs font-medium',
            status.className,
          )}
        >
          {status.text}
        </span>
      </div>

      {row.agent &&
      row.researcher &&
      row.agent.decision === row.researcher.decision &&
      row.agent.reason === row.researcher.reason ? (
        <div className="mt-3">
          <Suggestion
            who="You agreed with the agent"
            decision={row.researcher.decision}
            reason={row.researcher.reason}
            accent
          />
        </div>
      ) : (
        (row.agent || row.researcher) && (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {row.agent && (
              <Suggestion
                who="Agent suggests"
                decision={row.agent.decision}
                reason={row.agent.reason}
                accent
              />
            )}
            {row.researcher && (
              <Suggestion
                who="You chose"
                decision={row.researcher.decision}
                reason={row.researcher.reason}
              />
            )}
          </div>
        )
      )}

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button
          disabled={busy}
          size="sm"
          variant={row.included === true ? 'primary' : 'default'}
          aria-label={`Include ${row.paper.title}`}
          aria-pressed={row.included === true}
          onClick={() => decide(row.paper.id, 'include')}
        >
          <Icon.Check aria-hidden />
          Include
        </Button>
        <Button
          disabled={busy}
          size="sm"
          variant={row.included === false ? 'danger' : 'default'}
          aria-label={`Exclude ${row.paper.title}`}
          aria-pressed={row.included === false}
          onClick={() => decide(row.paper.id, 'exclude')}
        >
          <Icon.X aria-hidden />
          Exclude
        </Button>
      </div>
    </li>
  )
}

function Suggestion({
  who,
  decision,
  reason,
  accent = false,
}: {
  who: string
  decision: 'include' | 'exclude'
  reason: string
  accent?: boolean
}) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-lg border px-3 py-2',
        accent ? 'border-primary/20 bg-primary/5' : 'border-border bg-muted/30',
      )}
    >
      <div className="flex items-center gap-2 text-xs">
        <span className="font-medium text-muted-foreground">{who}</span>
        <span
          className={cn(
            'rounded px-1.5 py-px text-2xs font-semibold uppercase tracking-wide',
            decision === 'include'
              ? 'bg-success/15 text-success'
              : 'bg-destructive/15 text-destructive',
          )}
        >
          {decision}
        </span>
      </div>
      {reason && (
        <p className="m-0 mt-1 break-words text-sm leading-relaxed text-foreground/90">{reason}</p>
      )}
    </div>
  )
}
