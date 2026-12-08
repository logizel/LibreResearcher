import type { AuditEntry, Job } from '@libre/contracts'
import {
  Button,
  cn,
  EmptyState,
  FilterChips,
  invoke,
  PageHeader,
  ProgressLog,
  ProgressSummary,
  StatusDot,
} from '@libre/ui'
import { Activity, ChevronRight, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { uiModules } from '../../modules.ui'
import { ErrorNote } from '../ErrorNote'
import { AreaIcon, areaLabel, jobTitle } from '../shell/screens'
import type { Workspace } from '../store'
import { useAction } from '../useAction'

const FINISHED: Job['status'][] = ['succeeded', 'failed', 'cancelled']

/** The project's audit log, loaded again whenever a job changes. */
function useAudit({ project, jobs }: Workspace): AuditEntry[] {
  const [audit, setAudit] = useState<AuditEntry[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `jobs` is the signal to load again
  useEffect(() => {
    if (!project) return setAudit([])
    let current = true
    window.libre.invoke('audit:list').then(
      (entries) => current && setAudit(entries),
      () => {},
    )
    return () => {
      current = false
    }
  }, [project, jobs])
  return audit
}

/** A job's status in words, and how it looks. */
const STATUS: Record<Job['status'], { label: string; className: string }> = {
  queued: { label: 'Queued', className: 'border-border text-muted-foreground' },
  running: { label: 'Running', className: 'border-info/30 bg-info/10 text-info' },
  waiting_approval: {
    label: 'Waiting for you',
    className: 'border-warning/40 bg-warning/10 text-warning-text',
  },
  succeeded: { label: 'Done', className: 'border-success/30 bg-success/10 text-success' },
  failed: {
    label: 'Failed',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
  cancelled: { label: 'Cancelled', className: 'border-border text-muted-foreground' },
}

type Filter = 'all' | 'live' | 'waiting' | 'failed'

function matches(job: Job, filter: Filter): boolean {
  if (filter === 'live') return job.status === 'running' || job.status === 'queued'
  if (filter === 'waiting') return job.status === 'waiting_approval'
  if (filter === 'failed') return job.status === 'failed'
  return true
}

/** "3m 12s", or "just now". */
function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** "literature.plan" is "Plan"; "approval.approved" is "Approval approved". */
const actionText = (action: string) => {
  const t = action
    .replace(/[._]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export function Jobs({ workspace }: { workspace: Workspace }) {
  const { error, run } = useAction()
  const audit = useAudit(workspace)
  const { project, jobs, progress } = workspace
  const [filter, setFilter] = useState<Filter>('all')
  const [auditOpen, setAuditOpen] = useState(true)
  const now = Date.now()

  const demos = uiModules.filter((m) => m.demo)
  const shown = [...jobs].reverse().filter((j) => matches(j, filter))
  const count = (f: Filter) => jobs.filter((j) => matches(j, f)).length

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        title="Activity"
        description="Every job the agents ran in this project, newest first, and the audit log of who did what."
        actions={
          demos.length > 0
            ? demos.map(
                ({ id, demo }) =>
                  demo && (
                    <Button
                      key={id}
                      size="sm"
                      disabled={!project}
                      onClick={() =>
                        run(() =>
                          invoke('jobs:enqueue', {
                            module: id,
                            type: demo.type,
                            input: demo.input,
                          }),
                        )
                      }
                    >
                      <Play aria-hidden />
                      Run demo: {demo.label}
                    </Button>
                  ),
              )
            : undefined
        }
      />
      <ErrorNote message={error} />
      {!project && (
        <EmptyState
          icon={<Activity />}
          title="No project is open"
          className="rounded-xl border border-dashed border-border"
        >
          Open a project to see what its agents did.
        </EmptyState>
      )}

      {project && jobs.length === 0 && (
        <EmptyState
          icon={<Activity />}
          title="No jobs yet"
          className="rounded-xl border border-dashed border-border"
        >
          Jobs start when you create a project or run an area's agents.
        </EmptyState>
      )}

      {jobs.length > 0 && (
        <FilterChips
          label="Show jobs"
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'all' as const, label: 'All', count: jobs.length },
            { key: 'live' as const, label: 'Running', tone: 'info' as const, count: count('live') },
            {
              key: 'waiting' as const,
              label: 'Waiting for you',
              tone: 'warning' as const,
              count: count('waiting'),
            },
            {
              key: 'failed' as const,
              label: 'Failed',
              tone: 'danger' as const,
              count: count('failed'),
            },
          ].filter((o) => o.key === 'all' || o.count > 0)}
        />
      )}

      <div className="flex flex-col gap-3">
        {shown.map((job) => {
          const live = !FINISHED.includes(job.status)
          const events = progress[job.id] ?? []
          const status = STATUS[job.status]
          const took = (live ? now : job.updatedAt) - job.createdAt
          return (
            <article
              key={job.id}
              aria-label={job.type}
              className={cn(
                'flex flex-col gap-3 rounded-xl border bg-card px-4 py-3',
                job.status === 'waiting_approval' ? 'border-warning/40' : 'border-border',
              )}
            >
              <header className="flex items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted [&_svg]:size-4">
                  <AreaIcon module={job.module} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2">
                    <StatusDot
                      status={
                        job.status === 'waiting_approval'
                          ? 'attention'
                          : job.status === 'succeeded'
                            ? 'done'
                            : job.status === 'failed'
                              ? 'failed'
                              : job.status === 'running'
                                ? 'running'
                                : 'idle'
                      }
                    />
                    <strong className="truncate text-sm font-semibold">{jobTitle(job.type)}</strong>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {areaLabel(job.module)}
                    {job.parentJobId ? ' · helper job' : ''} ·{' '}
                    {new Date(job.createdAt).toLocaleString([], {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}{' '}
                    · {duration(took)}
                  </span>
                </div>
                <span
                  className={cn(
                    'shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium',
                    status.className,
                  )}
                >
                  {status.label}
                </span>
                {live && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    className="hover:text-destructive"
                    onClick={() => run(() => window.libre.invoke('jobs:cancel', job.id))}
                  >
                    Cancel
                  </Button>
                )}
              </header>
              <ErrorNote message={job.error} />
              {live && <ProgressSummary latest={events.at(-1)} />}
              {/* While a job runs, its newest message is the summary above, not a log line too. */}
              {(live ? events.length > 1 : events.length > 0) && (
                <ProgressLog events={live ? events.slice(0, -1) : events} />
              )}
            </article>
          )
        })}
      </div>

      {audit.length > 0 && (
        <section aria-label="Audit log" className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={auditOpen}
            onClick={() => setAuditOpen(!auditOpen)}
            className="flex items-center gap-2 self-start text-sm font-semibold"
          >
            <ChevronRight
              aria-hidden
              className={cn('size-4 transition-transform', auditOpen && 'rotate-90')}
            />
            Audit log
            <span className="text-xs font-normal text-muted-foreground">
              {audit.length} entries, kept in the project for the AI-use statement
            </span>
          </button>
          {auditOpen && (
            <div className="max-h-[28rem] overflow-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Time</th>
                    <th className="px-3 py-2 text-left font-medium">Who</th>
                    <th className="px-3 py-2 text-left font-medium">Area</th>
                    <th className="px-3 py-2 text-left font-medium">What</th>
                    <th className="px-3 py-2 text-left font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {[...audit].reverse().map((entry) => (
                    <tr key={entry.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-3 py-1.5 tabular-nums text-muted-foreground">
                        {new Date(entry.ts).toLocaleString([], {
                          dateStyle: 'short',
                          timeStyle: 'medium',
                        })}
                      </td>
                      <td className="px-3 py-1.5 capitalize">{entry.actor}</td>
                      <td className="px-3 py-1.5">{areaLabel(entry.module)}</td>
                      <td className="px-3 py-1.5">
                        {actionText(entry.action)}
                        {entry.model && (
                          <span className="ml-1.5 font-mono text-2xs text-muted-foreground">
                            {entry.model.modelId}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-2xs text-muted-foreground">
                        {entry.action}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </section>
  )
}
