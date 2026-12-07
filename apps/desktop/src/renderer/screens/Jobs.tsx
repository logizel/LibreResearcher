import type { AuditEntry, Job } from '@libre/contracts'
import { Button, EmptyState, invoke, ProgressLog, ProgressSummary, StatusDot } from '@libre/ui'
import { Activity, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { uiModules } from '../../modules.ui'
import { ErrorNote } from '../ErrorNote'
import { areaLabel, jobTitle } from '../shell/screens'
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

export function Jobs({ workspace }: { workspace: Workspace }) {
  const { error, run } = useAction()
  const audit = useAudit(workspace)
  const { project, jobs, progress } = workspace

  const demos = uiModules.filter((m) => m.demo)

  return (
    <section className="app-screen">
      <h1>Activity</h1>
      <p>Every job the agents ran in this project, newest first.</p>
      <ErrorNote message={error} />
      {!project && <p className="app-muted">Open a project to run jobs.</p>}

      {demos.length > 0 && (
        <div className="app-row">
          {demos.map(
            ({ id, demo }) =>
              demo && (
                <Button
                  key={id}
                  size="sm"
                  disabled={!project}
                  onClick={() =>
                    run(() =>
                      invoke('jobs:enqueue', { module: id, type: demo.type, input: demo.input }),
                    )
                  }
                >
                  <Play aria-hidden />
                  Run demo: {demo.label}
                </Button>
              ),
          )}
        </div>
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

      {[...jobs].reverse().map((job) => {
        const live = !FINISHED.includes(job.status)
        return (
          <article key={job.id} className="app-card" aria-label={job.type}>
            <header className="flex items-center gap-2.5">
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
              <div className="flex min-w-0 flex-1 flex-col">
                <strong className="truncate text-sm font-semibold">{jobTitle(job.type)}</strong>
                <span className="truncate font-mono text-2xs text-muted-foreground">
                  {areaLabel(job.module)} · {job.type}
                </span>
              </div>
              <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                {job.status}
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
            {live && <ProgressSummary latest={progress[job.id]?.at(-1)} />}
            <ProgressLog events={progress[job.id] ?? []} />
          </article>
        )
      })}

      {audit.length > 0 && (
        <>
          <h2>Audit log</h2>
          <table className="app-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Who</th>
                <th>Area</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {[...audit].reverse().map((entry) => (
                <tr key={entry.id}>
                  <td className="tabular-nums text-muted-foreground">
                    {new Date(entry.ts).toLocaleString()}
                  </td>
                  <td>{entry.actor}</td>
                  <td>{entry.module}</td>
                  <td className="font-mono text-xs">{entry.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
