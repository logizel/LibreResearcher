import type { EvidenceCell, Job } from '@libre/contracts'
import {
  Alert,
  Button,
  EmptyState,
  featureCall,
  Icon,
  invoke,
  LoadingState,
  PageHeader,
  ProgressBar,
  readProgressData,
  Tooltip,
  useFeatureCall,
  useJobProgress,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import type { EvidencePaper, EvidenceTable } from '../types'

const COLUMNS = [
  ['method', 'Method'],
  ['dataset', 'Dataset'],
  ['metric', 'Metric'],
  ['result', 'Result'],
  ['conditions', 'Holds when'],
] as const

type Column = EvidenceCell['column']

const LIVE = new Set<Job['status']>(['queued', 'running'])
const PAGE = 40

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * The evidence table: one row per included paper, with method, dataset, metric, result and
 * the conditions of the result. Each cell links to the passage it rests on. The agent suggests cells; the researcher confirms them,
 * and only confirmed cells reach the Ideas area.
 */
export function Evidence() {
  const { data, error, loading } = useFeatureCall<EvidenceTable>(
    'literature',
    'evidence.list',
    {},
    { topics: ['evidence'] },
  )
  const jobs = useJobs()
  const job = jobs.findLast((j) => j.type === 'literature.evidence')
  const running = job !== undefined && LIVE.has(job.status)
  const events = useJobProgress(running ? job?.id : undefined)
  const last = events.at(-1)
  const progress = last ? readProgressData(last.data) : {}
  const [actionError, setActionError] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE)

  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null)
    try {
      await fn()
    } catch (e) {
      setActionError(messageOf(e))
    }
  }

  const extract = () =>
    act(() =>
      invoke('jobs:enqueue', { module: 'literature', type: 'literature.evidence', input: {} }),
    )
  const confirm = (where: { paperId: string; column?: Column }) =>
    act(() => featureCall('literature', 'evidence.confirm', where))
  const remove = (paperId: string, column: Column) =>
    act(() => featureCall('literature', 'evidence.remove', { paperId, column }))

  const papers = data?.papers ?? []
  const cells = papers.flatMap((p) => p.cells)
  const suggested = cells.filter((c) => !c.confirmed).length
  const confirmed = cells.length - suggested
  const filled = papers.filter((p) => p.cells.length > 0).length
  // Cells suggested while screening rest on the abstract: those papers still have to be read.
  const missing = papers.filter(
    (p) => !p.cells.some((c) => c.confirmed || c.quote !== undefined),
  ).length
  const abstractOnly = papers.filter((p) => p.cells.length > 0 && p.text === 'abstract').length

  return (
    <section className="lit-evidence flex flex-col gap-6">
      <PageHeader
        eyebrow="Literature"
        title="Evidence"
        description="What each included paper used and found. Every cell links to the passage it comes from. Confirm the cells you agree with; only confirmed cells reach Ideas."
        actions={
          papers.length > 0 && (
            <Button
              variant="primary"
              onClick={() => void extract()}
              disabled={running || missing === 0}
            >
              <Icon.Sparkles aria-hidden />
              {running
                ? 'Extracting…'
                : filled === 0
                  ? 'Extract evidence'
                  : missing > 0
                    ? `Extract for ${missing} more papers`
                    : 'Every paper has evidence'}
            </Button>
          )
        }
      />

      {(error ?? actionError) && <Alert variant="error">{error ?? actionError}</Alert>}
      {job?.status === 'failed' && job.error && !running && (
        <Alert variant="error">The last extraction failed: {job.error}</Alert>
      )}

      {running && (
        <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Icon.Loader2 aria-hidden className="size-4 animate-spin text-primary" />
            {last?.message ?? 'Starting the evidence agent'}
            {progress.done !== undefined && progress.total !== undefined && (
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                {progress.done} of {progress.total}
              </span>
            )}
          </div>
          {progress.done !== undefined && progress.total !== undefined && (
            <ProgressBar done={progress.done} total={progress.total} label="Extraction progress" />
          )}
          <p className="m-0 text-xs text-muted-foreground">
            Cells appear below as each group of papers is read. Papers without a PDF use their
            abstract.
          </p>
        </div>
      )}

      {papers.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span>
            <strong className="font-semibold text-foreground">{filled}</strong> of {papers.length}{' '}
            included papers have evidence
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-success" />
            {confirmed} confirmed
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-warning" />
            {suggested} to review
          </span>
        </div>
      )}

      {abstractOnly > 0 && (
        <Alert variant="warning">
          {abstractOnly} of {filled} papers with evidence {abstractOnly === 1 ? 'rests' : 'rest'}{' '}
          only on an abstract. An abstract rarely gives the dataset or the exact result. Add the
          PDFs of the papers that matter most before you build on them. The paper's methodology
          section says how many were read in full.
        </Alert>
      )}

      {!data && loading && <LoadingState label="Loading the evidence table" timer={false} />}
      {data && papers.length === 0 && (
        <EmptyState
          icon={<Icon.Table2 />}
          title="No included papers yet"
          className="rounded-xl border border-dashed border-border"
        >
          No included papers yet. Screen papers first, then extract their evidence here.{' '}
          <Link className="text-foreground underline underline-offset-4" to="/literature/screening">
            Open screening
          </Link>
        </EmptyState>
      )}
      {data && papers.length > 0 && filled === 0 && !running && (
        <EmptyState
          icon={<Icon.Sparkles />}
          title="The table is empty"
          className="rounded-xl border border-dashed border-border"
        >
          Press Extract evidence. The agent reads each included paper (its PDF, or its abstract when
          there is no PDF) and suggests a method, dataset, metric, result and the conditions it
          holds under, each citing a passage.
        </EmptyState>
      )}

      {filled > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[1040px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[23%]" />
              <col />
              <col />
              <col />
              <col />
              <col />
              <col className="w-20" />
            </colgroup>
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left text-xs font-medium text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Paper</th>
                {COLUMNS.map(([column, label]) => (
                  <th key={column} className="px-3 py-2.5 font-medium">
                    {label}
                  </th>
                ))}
                <th className="px-3 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {papers.slice(0, shown).map((paper) => (
                <EvidenceRow
                  key={paper.paperId}
                  paper={paper}
                  quotes={data?.quotes ?? {}}
                  onConfirm={confirm}
                  onRemove={remove}
                />
              ))}
            </tbody>
          </table>
          {papers.length > shown && (
            <div className="flex justify-center border-t border-border p-2">
              <Button size="sm" variant="ghost-muted" onClick={() => setShown(shown + PAGE)}>
                Show {Math.min(PAGE, papers.length - shown)} more of {papers.length - shown}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

const TEXT_NOTE: Record<NonNullable<EvidencePaper['text']>, string | null> = {
  pdf: null,
  abstract: 'Abstract only',
  none: 'No text yet',
}

function EvidenceRow({
  paper,
  quotes,
  onConfirm,
  onRemove,
}: {
  paper: EvidencePaper
  quotes: NonNullable<EvidenceTable['quotes']>
  onConfirm: (where: { paperId: string; column?: Column }) => void
  onRemove: (paperId: string, column: Column) => void
}) {
  const pending = paper.cells.some((c) => !c.confirmed)
  const note = TEXT_NOTE[paper.text ?? 'pdf']
  return (
    <tr className="group border-b border-border align-top last:border-0 hover:bg-muted/30">
      <td className="px-4 py-3">
        <Link
          to={`/literature/paper/${paper.paperId}`}
          className="line-clamp-3 font-medium leading-snug text-foreground hover:underline hover:underline-offset-4"
        >
          {paper.title}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {paper.year && <span>{paper.year}</span>}
          {note && (
            <span className="rounded-full border border-border px-1.5 py-px text-2xs">{note}</span>
          )}
        </div>
      </td>
      {COLUMNS.map(([column, label]) => {
        const cell = paper.cells.find((c) => c.column === column)
        return (
          <td key={column} className="px-3 py-3">
            {cell ? (
              <EvidenceValue
                cell={cell}
                label={label}
                quote={quotes[cell.passageId]}
                onConfirm={() => onConfirm({ paperId: paper.paperId, column })}
                onRemove={() => onRemove(paper.paperId, column)}
              />
            ) : (
              <span className="text-muted-foreground/60">—</span>
            )}
          </td>
        )
      })}
      <td className="px-3 py-3 text-right">
        {pending && (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={`Confirm the row of ${paper.title}`}
            onClick={() => onConfirm({ paperId: paper.paperId })}
          >
            <Icon.CheckCheck aria-hidden />
            Row
          </Button>
        )}
      </td>
    </tr>
  )
}

function EvidenceValue({
  cell,
  label,
  quote,
  onConfirm,
  onRemove,
}: {
  cell: EvidenceCell
  label: string
  quote?: { page: number; text: string }
  onConfirm: () => void
  onRemove: () => void
}) {
  const where = quote ? (quote.page === 0 ? 'Abstract' : `Page ${quote.page}`) : null
  return (
    <div
      className={
        cell.confirmed
          ? 'flex flex-col gap-1'
          : 'flex flex-col gap-1 rounded-md border border-dashed border-warning/50 bg-warning/5 px-2 py-1.5'
      }
    >
      <Tooltip
        side="top"
        content={
          quote && cell.confirmed ? (
            <span className="block text-left">
              <span className="font-semibold">{where}: </span>
              {quote.text}
            </span>
          ) : undefined
        }
      >
        <Link
          to={`/literature/paper/${cell.paperId}?passage=${cell.passageId}`}
          className="break-words text-[13px] leading-snug text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          {/* Models often write non-breaking hyphens, which stop long words from wrapping. */}
          {cell.value.replace(/\u2011/g, '-')}
        </Link>
      </Tooltip>
      {!cell.confirmed && quote && (
        <blockquote className="m-0 border-l-2 border-border pl-2 text-xs leading-snug text-muted-foreground">
          <span className="font-medium">{where}: </span>
          {quote.text}
        </blockquote>
      )}
      {!cell.confirmed && (
        <div className="flex items-center gap-1">
          <span className="mr-auto text-2xs font-medium text-warning-text">suggested</span>
          <button
            type="button"
            aria-label={`Confirm ${label}: ${cell.value}`}
            onClick={onConfirm}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-success/15 hover:text-success"
          >
            <Icon.Check className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`Remove ${label}: ${cell.value}`}
            onClick={onRemove}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
          >
            <Icon.X className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
