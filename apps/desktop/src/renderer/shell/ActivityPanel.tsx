import type { Approval, Job, JobId } from '@libre/contracts'
import {
  ApprovalCard,
  Button,
  cn,
  EmptyState,
  type ProgressEvent,
  ProgressLog,
  ProgressSummary,
  type Status,
  StatusDot,
  Tooltip,
} from '@libre/ui'
import { ArrowUpRight, ChevronRight, Coffee, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { approvalView } from '../approvalViews'
import { APPROVAL_TITLES } from '../assistant/logic'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'
import { useRespond } from '../useRespond'
import { AreaIcon, areaLabel, jobTitle } from './screens'
import { mod } from './useShortcuts'

const FINISHED: Job['status'][] = ['succeeded', 'failed', 'cancelled']

function jobStatus(job: Job, waiting: Set<string>): Status {
  if (waiting.has(job.id) || job.status === 'waiting_approval') return 'attention'
  if (job.status === 'succeeded') return 'done'
  if (job.status === 'failed') return 'failed'
  if (job.status === 'cancelled' || job.status === 'queued') return 'idle'
  return 'running'
}

/** "2m ago", "just now". */
function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

function Group({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <h3 className="m-0 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
        {title}
        {count !== undefined && count > 0 && (
          <span className="tabular-nums text-muted-foreground/70">{count}</span>
        )}
      </h3>
      {children}
    </section>
  )
}

/**
 * The right panel: what needs the researcher, what runs now and what finished lately. It lets
 * them answer an approval or follow a job without leaving the screen they are on.
 */
export function ActivityPanel({
  jobs,
  pending,
  progress,
  selectedJob,
  selectJob,
  close,
  openScreen,
}: {
  jobs: Job[]
  pending: Approval[]
  progress: Record<string, ProgressEvent[]>
  selectedJob: JobId | null
  selectJob: (id: JobId | null) => void
  close: () => void
  openScreen: (path: string) => void
}) {
  const { error: respondError, respond } = useRespond()
  const { error: cancelError, run } = useAction()
  const [openApproval, setOpenApproval] = useState<string | null>(null)
  const waiting = new Set<string>(pending.map((a) => a.jobId))
  const byId = new Map(jobs.map((j) => [j.id, j]))
  const live = jobs.filter((j) => !FINISHED.includes(j.status)).reverse()
  const recent = jobs
    .filter((j) => FINISHED.includes(j.status))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 6)

  const jobRow = (job: Job) => {
    const selected = selectedJob === job.id
    const latest = progress[job.id]?.at(-1)
    return (
      <div
        key={job.id}
        className={cn(
          'rounded-lg border transition-colors',
          selected ? 'border-border bg-muted/50' : 'border-transparent hover:bg-muted/60',
        )}
      >
        <button
          type="button"
          aria-expanded={selected}
          onClick={() => selectJob(selected ? null : job.id)}
          className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            <StatusDot status={jobStatus(job, waiting)} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px] font-medium">{jobTitle(job.type)}</span>
            <span className="flex items-center gap-1 truncate text-2xs text-muted-foreground">
              <AreaIcon module={job.module} className="size-3" />
              {areaLabel(job.module)} · {job.status.replace('_', ' ')} · {ago(job.updatedAt)}
            </span>
          </span>
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform',
              selected && 'rotate-90',
            )}
          />
        </button>
        {!selected && !FINISHED.includes(job.status) && latest && (
          <p className="m-0 truncate px-2 pb-1.5 pl-[2.1rem] text-xs text-muted-foreground">
            {latest.message}
          </p>
        )}
        {selected && (
          <div className="flex flex-col gap-2.5 px-2 pb-2.5">
            {job.error && <p className="m-0 text-xs text-destructive">{job.error}</p>}
            {!FINISHED.includes(job.status) && <ProgressSummary latest={latest} />}
            <ProgressLog events={progress[job.id] ?? []} />
            {!FINISHED.includes(job.status) && (
              <Button
                size="xs"
                variant="ghost-muted"
                className="self-start hover:text-destructive"
                onClick={() => run(() => window.libre.invoke('jobs:cancel', job.id))}
              >
                Cancel job
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }

  const nothing = pending.length === 0 && live.length === 0 && recent.length === 0

  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border pl-3.5 pr-1.5">
        <h2 className="m-0 flex-1 text-sm font-semibold">Activity</h2>
        <Tooltip content="Open as a page">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label="Open activity as a page"
            onClick={() => openScreen('/jobs')}
          >
            <ArrowUpRight />
          </Button>
        </Tooltip>
        <Tooltip content="Close panel" shortcut={`${mod}J`}>
          <Button variant="ghost-muted" size="icon-sm" aria-label="Close panel" onClick={close}>
            <X />
          </Button>
        </Tooltip>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-2.5">
        <ErrorNote message={respondError ?? cancelError} />
        {nothing && (
          <EmptyState icon={<Coffee />} title="All quiet">
            Agents you start show up here, with anything they need from you.
          </EmptyState>
        )}

        {pending.length > 0 && (
          <Group title="Needs you" count={pending.length}>
            {pending.map((approval) => {
              const job = byId.get(approval.jobId)
              const expanded = openApproval === approval.id
              return (
                <div key={approval.id} className="flex flex-col gap-2">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpenApproval(expanded ? null : approval.id)}
                    className={cn(
                      'flex w-full min-w-0 items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                      expanded
                        ? 'border-warning/40 bg-warning/5'
                        : 'border-warning/30 hover:bg-warning/5',
                    )}
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      <StatusDot status="attention" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-medium">
                        <span className="first-letter:uppercase">
                          Review {APPROVAL_TITLES[approval.kind]}
                        </span>
                      </span>
                      <span className="truncate text-2xs text-muted-foreground">
                        {job ? `${jobTitle(job.type)} · ` : ''}
                        {ago(approval.createdAt)}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        'size-3.5 shrink-0 text-muted-foreground transition-transform',
                        expanded && 'rotate-90',
                      )}
                    />
                  </button>
                  {expanded && (
                    <PanelApproval
                      approval={approval}
                      jobs={jobs}
                      onRespond={(answer) => respond(approval.id, answer)}
                      open={openScreen}
                    />
                  )}
                </div>
              )
            })}
          </Group>
        )}

        {live.length > 0 && (
          <Group title="Running" count={live.length}>
            {live.map(jobRow)}
          </Group>
        )}

        {recent.length > 0 && <Group title="Recent">{recent.map(jobRow)}</Group>}
      </div>
    </>
  )
}

/** An approval in the panel: the area's own view in words, with the raw proposal a click away. */
function PanelApproval({
  approval,
  jobs,
  onRespond,
  open,
}: {
  approval: Approval
  jobs: Job[]
  onRespond: Parameters<typeof ApprovalCard>[0]['onRespond']
  open: (path: string) => void
}) {
  const View = approvalView(approval, jobs)
  const [raw, setRaw] = useState(false)
  const title = APPROVAL_TITLES[approval.kind]
  if (!View) return <ApprovalCard approval={approval} onRespond={onRespond} title={title} />
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-card p-3">
      <View approval={approval} onRespond={onRespond} open={open} />
      <button
        type="button"
        aria-expanded={raw}
        onClick={() => setRaw(!raw)}
        className="self-start text-xs text-muted-foreground hover:text-foreground"
      >
        {raw ? 'Hide the details' : 'Everything, or edit'}
      </button>
      {raw && <ApprovalCard approval={approval} onRespond={onRespond} title={title} />}
    </div>
  )
}
