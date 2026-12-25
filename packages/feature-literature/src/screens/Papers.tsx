import type { Job, SearchLogEntry } from '@libre/contracts'
import { SOURCE_LABELS } from '@libre/contracts'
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
  StatTile,
  useFeatureCall,
  useJobProgress,
  useJobs,
} from '@libre/ui'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { failureLines, sourceHealth } from '../sources/failures'
import type { PaperListAnswer, PaperListRow } from '../types'

const LIVE = new Set<Job['status']>(['queued', 'running'])
const PAGE = 40

type Filter = 'all' | 'undecided' | 'included' | 'excluded' | 'pdf' | 'nopdf'
type Sort = 'relevance' | 'newest' | 'title'

const FILTERS: { key: Filter; label: string; tone?: 'success' | 'warning' | 'muted' | 'danger' }[] =
  [
    { key: 'all', label: 'All' },
    { key: 'undecided', label: 'Undecided', tone: 'warning' },
    { key: 'included', label: 'Included', tone: 'success' },
    { key: 'excluded', label: 'Excluded', tone: 'muted' },
    { key: 'pdf', label: 'PDF read' },
    { key: 'nopdf', label: 'No PDF', tone: 'danger' },
  ]

function matches(row: PaperListRow, filter: Filter): boolean {
  switch (filter) {
    case 'undecided':
      return row.included === null
    case 'included':
      return row.included === true
    case 'excluded':
      return row.included === false
    case 'pdf':
      return row.pdfStatus === 'ok'
    case 'nopdf':
      return row.pdfStatus === 'failed'
    default:
      return true
  }
}

/** What a running literature job is called on this screen. */
const JOB_LABELS: Record<string, string> = {
  'literature.plan': 'Planning the search',
  'literature.research': 'Searching the paper sources',
  'literature.process': 'Reading PDFs',
  'literature.screen': 'Screening papers',
  'literature.evidence': 'Extracting evidence',
  'literature.followCitations': 'Following citations',
  'literature.importPapers': 'Importing papers',
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Every paper the searches found: find one, read its PDF, and include or exclude it. */
export function Papers() {
  const { data, error, loading } = useFeatureCall<PaperListAnswer>(
    'literature',
    'papers.list',
    {},
    { topics: ['papers', 'screening'] },
  )
  const jobs = useJobs()
  const running = jobs.filter((j) => j.type.startsWith('literature.') && LIVE.has(j.status))
  const screening = running.some((j) => j.type === 'literature.screen')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('relevance')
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

  const enqueue = (type: string, input: unknown) =>
    run(type, () => invoke('jobs:enqueue', { module: 'literature', type, input }))

  const planSearch = () =>
    run('literature.plan', async () => {
      const project = await invoke('project:current')
      if (!project) throw new Error('Open a project first.')
      await invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.plan',
        input: {
          topic: project.topic,
          venue: project.venue,
          yearFrom: project.yearFrom,
          yearTo: project.yearTo,
        },
      })
    })

  const decide = (paperId: string, decision: 'include' | 'exclude') =>
    run(paperId, () => featureCall('literature', 'papers.decide', { paperId, decision }))

  const rows = data?.papers ?? []
  const counts = useMemo(() => {
    const c = {} as Record<Filter, number>
    for (const f of FILTERS) c[f.key] = rows.filter((row) => matches(row, f.key)).length
    return c
  }, [rows])

  const needle = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    const list = rows.filter(
      (row) =>
        matches(row, filter) &&
        (!needle ||
          row.paper.title.toLowerCase().includes(needle) ||
          row.paper.authors.some((a) => a.toLowerCase().includes(needle))),
    )
    if (sort === 'newest') return [...list].sort((a, b) => b.paper.year - a.paper.year)
    if (sort === 'title')
      return [...list].sort((a, b) => a.paper.title.localeCompare(b.paper.title))
    return list
  }, [rows, filter, needle, sort])

  // Papers whose PDF the next run reads: included first, then undecided (see listPapersToProcess).
  const toRead = rows.filter((r) => r.pdfStatus === null || r.pdfStatus === 'pending').length
  const included = counts.included ?? 0
  const basicReader = rows.filter((r) => r.pdfFallback)

  return (
    <section className="lit-papers flex flex-col gap-6">
      <PageHeader
        eyebrow="Literature"
        title="Papers"
        description="Every paper the searches found. Read its PDF, and decide which ones your review keeps."
        actions={
          <>
            <Button
              variant="ghost-muted"
              disabled={busy !== null}
              onClick={planSearch}
              title="The planner drafts a new brief and new searches for the project's topic"
            >
              <Icon.Search aria-hidden />
              Plan search
            </Button>
            <Button
              disabled={busy !== null || toRead === 0}
              onClick={() =>
                enqueue('literature.process', { limit: Math.min(100, Math.max(10, included)) })
              }
              title="Downloads free PDFs, included papers first, and splits them into citable passages"
            >
              <Icon.FileText aria-hidden />
              Read PDFs
            </Button>
            <Button
              variant="primary"
              disabled={busy !== null || screening || counts.undecided === 0}
              onClick={() => enqueue('literature.screen', {})}
              title="The screening agent suggests include or exclude for every undecided paper"
            >
              <Icon.ListChecks aria-hidden />
              Screen papers
            </Button>
          </>
        }
      />

      {rows.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Papers" value={rows.length.toLocaleString()} hint="from every search" />
          <StatTile
            label="Included"
            value={included.toLocaleString()}
            tone="success"
            hint={`${counts.undecided.toLocaleString()} still undecided`}
          />
          <StatTile
            label="Excluded"
            value={counts.excluded.toLocaleString()}
            tone="muted"
            hint="kept in the search log"
          />
          <StatTile
            label="PDFs read"
            value={counts.pdf.toLocaleString()}
            hint={
              counts.nopdf > 0 ? `${counts.nopdf} without a free PDF` : 'free, legal copies only'
            }
          />
        </div>
      )}

      {(error ?? actionError) && <Alert variant="error">{error ?? actionError}</Alert>}

      {basicReader.length > 0 && (
        <Alert variant="warning">
          {basicReader.length} of {counts.pdf} PDFs were read with the basic reader, which loses
          tables, headings and formulas, so evidence from them may be thin. Docling said:{' '}
          {basicReader[0]?.pdfFallback}
        </Alert>
      )}

      {running.map((job) => (
        <RunningJob key={job.id} job={job} />
      ))}

      {data && data.searchLog.length > 0 && <SearchLogSummary log={data.searchLog} />}

      {!data && loading && <LoadingState label="Loading papers" timer={false} />}
      {data && rows.length === 0 && (
        <EmptyState
          icon={<Icon.FileText />}
          title="No papers yet"
          className="rounded-xl border border-dashed border-border"
        >
          Tell the Assistant your topic, or press Plan search. The papers the searches find appear
          here.
        </EmptyState>
      )}

      {rows.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <FilterChips
              label="Show papers"
              value={filter}
              onChange={(f) => {
                setFilter(f)
                setShown(PAGE)
              }}
              options={FILTERS.filter((f) => f.key === 'all' || counts[f.key] > 0).map((f) => ({
                ...f,
                count: counts[f.key],
              }))}
            />
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <Icon.Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  aria-label="Find a paper by title or author"
                  placeholder="Find by title or author"
                  className="pl-8"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setShown(PAGE)
                  }}
                />
              </div>
              <select
                aria-label="Sort papers"
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
              >
                <option value="relevance">Most relevant</option>
                <option value="newest">Newest</option>
                <option value="title">Title</option>
              </select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="m-0 py-6 text-center text-sm text-muted-foreground">
              No paper matches. Clear the search or pick another filter.
            </p>
          ) : (
            <ul
              aria-label="Papers"
              className="m-0 flex list-none flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card p-0"
            >
              {filtered.slice(0, shown).map((row) => (
                <PaperRow
                  key={row.paper.id}
                  row={row}
                  decide={decide}
                  busy={busy === row.paper.id}
                />
              ))}
            </ul>
          )}
          {filtered.length > shown && (
            <div className="flex items-center justify-center gap-3">
              <span className="text-xs tabular-nums text-muted-foreground">
                {shown} of {filtered.length.toLocaleString()}
              </span>
              <Button variant="ghost-muted" size="sm" onClick={() => setShown(shown + PAGE)}>
                Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length - shown}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** A running literature job: what it does now, and how far it is. */
function RunningJob({ job }: { job: Job }) {
  const events = useJobProgress(job.id)
  const last = events.at(-1)
  const progress = last ? readProgressData(last.data) : {}
  const counted = progress.done !== undefined && progress.total !== undefined
  return (
    <div
      role="status"
      aria-label={JOB_LABELS[job.type] ?? 'A literature job is running'}
      className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3"
    >
      <div className="flex items-center gap-2 text-sm">
        <Icon.Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-muted-foreground" />
        <span className="shrink-0 font-medium">{JOB_LABELS[job.type] ?? job.type}</span>
        <span className="min-w-0 truncate text-muted-foreground">
          {last?.message ?? (job.status === 'queued' ? 'Waiting for a free slot' : 'Starting')}
        </span>
        {counted && (
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            {progress.done} of {progress.total}
          </span>
        )}
      </div>
      {counted && (
        <ProgressBar
          done={progress.done ?? 0}
          total={progress.total ?? 0}
          label={`${JOB_LABELS[job.type] ?? job.type} progress`}
        />
      )}
    </div>
  )
}

/** The search log, summed up per source, with every query a click away. */
function SearchLogSummary({ log }: { log: SearchLogEntry[] }) {
  const [open, setOpen] = useState(false)
  const sources = sourceHealth(log)
  const queries = new Set(log.map((e) => e.query.toLowerCase())).size
  // Half of its searches: what it would have found is missing from the review.
  const failing = sources.filter((s) => s.failed * 2 >= s.searches && s.failed > 0)

  return (
    <section
      aria-label="Search log"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 text-left"
      >
        <Icon.ChevronRight
          aria-hidden
          className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-90')}
        />
        <span className="text-sm font-medium">Search log</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {queries} {queries === 1 ? 'query' : 'queries'} across {sources.length} sources
        </span>
      </button>
      {failing.length > 0 && (
        <Alert variant="warning">
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {failureLines(log.filter((e) => failing.some((s) => s.source === e.source))).map(
              (line) => (
                <li key={line}>{line}</li>
              ),
            )}
          </ul>
          Papers that only these sources have are missing.
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {sources.map((s) => (
          <span
            key={s.label}
            title={s.error}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs',
              s.failed === s.searches
                ? 'border-destructive/30 bg-destructive/5 text-destructive'
                : 'border-border bg-muted/40 text-foreground',
            )}
          >
            <span className="font-medium">{s.label}</span>
            <span className="tabular-nums text-muted-foreground">
              {s.failed === s.searches
                ? 'failed'
                : `${s.results.toLocaleString()} results${s.failed > 0 ? `, ${s.failed} of ${s.searches} failed` : ''}`}
            </span>
          </span>
        ))}
      </div>
      {open && (
        <div className="max-h-80 overflow-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Source</th>
                <th className="px-3 py-2 text-left font-medium">Query</th>
                <th className="px-3 py-2 text-right font-medium">Results</th>
              </tr>
            </thead>
            <tbody>
              {log.map((e, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: append-only log without ids
                <tr key={i} className="border-t border-border">
                  <td className="whitespace-nowrap px-3 py-1.5">{SOURCE_LABELS[e.source]}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{e.query}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                    {e.error ? (
                      <span className="text-destructive" title={e.error}>
                        failed
                      </span>
                    ) : (
                      `${e.resultCount} results`
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

const PDF_STATE = {
  ok: { text: 'PDF read', className: 'text-success' },
  failed: { text: 'No PDF', className: 'text-muted-foreground' },
  pending: { text: 'PDF waiting', className: 'text-muted-foreground' },
} as const

/** One paper in the list: what it is, where it was found, its PDF, and the decision. */
function PaperRow({
  row,
  decide,
  busy,
}: {
  row: PaperListRow
  decide: (id: string, decision: 'include' | 'exclude') => void
  busy: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const { paper } = row
  const authors =
    paper.authors.length > 0
      ? `${paper.authors.slice(0, 3).join(', ')}${paper.authors.length > 3 ? ' et al.' : ''}`
      : null
  const meta = [authors, paper.year > 0 ? paper.year : null, paper.venue].filter(Boolean)
  const pdf = row.pdfStatus ? PDF_STATE[row.pdfStatus] : null
  const suggestion = row.researcher ?? row.agent

  return (
    <li className="group flex gap-4 px-4 py-3 transition-colors hover:bg-muted/30">
      <div className="min-w-0 flex-1">
        <Link
          to={`/literature/paper/${paper.id}`}
          className="line-clamp-2 font-medium leading-snug text-foreground decoration-muted-foreground/50 underline-offset-4 hover:underline"
        >
          {paper.title}
        </Link>
        {meta.length > 0 && (
          <p className="m-0 mt-0.5 truncate text-xs text-muted-foreground">{meta.join(' · ')}</p>
        )}
        {paper.abstract && (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            className={cn(
              'mt-1.5 block w-full text-left text-[13px] leading-relaxed text-foreground/75',
              !expanded && 'line-clamp-2',
            )}
          >
            {paper.abstract}
          </button>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-2xs">
          {paper.sources.map((s) => (
            <span
              key={s}
              className="rounded border border-border bg-muted/50 px-1.5 py-px text-muted-foreground"
            >
              {SOURCE_LABELS[s] ?? s}
            </span>
          ))}
          {paper.doi && (
            <span className="truncate font-mono text-muted-foreground/80">doi:{paper.doi}</span>
          )}
          {pdf && (
            <span
              className={cn('ml-1 font-medium', pdf.className)}
              title={row.pdfStatus === 'failed' ? (row.pdfError ?? undefined) : undefined}
            >
              {pdf.text}
            </span>
          )}
        </div>
        {suggestion && row.included === null && (
          <p className="m-0 mt-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              Agent suggests {suggestion.decision}:
            </span>{' '}
            {suggestion.reason}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <fieldset
          aria-label={`Decision for ${paper.title}`}
          className="m-0 inline-flex overflow-hidden rounded-lg border border-border p-0"
        >
          <button
            type="button"
            disabled={busy}
            aria-label={`Include ${paper.title}`}
            aria-pressed={row.included === true}
            onClick={() => decide(paper.id, 'include')}
            className={cn(
              'inline-flex h-7 items-center gap-1 px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
              row.included === true
                ? 'bg-success text-white'
                : 'text-muted-foreground hover:bg-success/10 hover:text-success',
            )}
          >
            <Icon.Check aria-hidden className="size-3.5" />
            Include
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={`Exclude ${paper.title}`}
            aria-pressed={row.included === false}
            onClick={() => decide(paper.id, 'exclude')}
            className={cn(
              'inline-flex h-7 items-center gap-1 border-l border-border px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
              row.included === false
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon.X aria-hidden className="size-3.5" />
            Exclude
          </button>
        </fieldset>
      </div>
    </li>
  )
}
