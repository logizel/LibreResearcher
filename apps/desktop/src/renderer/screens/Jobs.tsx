import type { AuditEntry, Job } from '@libre/contracts'
import { Button, invoke, ProgressLog, ProgressSummary } from '@libre/ui'
import { useEffect, useState } from 'react'
import { uiModules } from '../../modules.ui'
import { ErrorNote } from '../ErrorNote'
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

  return (
    <section className="app-screen">
      <h1>Jobs</h1>
      <ErrorNote message={error} />
      {!project && <p>Open a project to run jobs.</p>}

      <div className="app-row">
        {uiModules.map(
          ({ id, demo }) =>
            demo && (
              <Button
                key={id}
                disabled={!project}
                onClick={() =>
                  run(() =>
                    invoke('jobs:enqueue', { module: id, type: demo.type, input: demo.input }),
                  )
                }
              >
                Run demo: {demo.label}
              </Button>
            ),
        )}
      </div>

      {[...jobs].reverse().map((job) => (
        <article key={job.id} className="app-card" aria-label={job.type}>
          <header className="app-row">
            <strong>{job.type}</strong>
            <span className="app-muted">{job.status}</span>
            {!FINISHED.includes(job.status) && (
              <Button
                variant="danger"
                onClick={() => run(() => window.libre.invoke('jobs:cancel', job.id))}
              >
                Cancel
              </Button>
            )}
          </header>
          <ErrorNote message={job.error} />
          {!FINISHED.includes(job.status) && <ProgressSummary latest={progress[job.id]?.at(-1)} />}
          <ProgressLog events={progress[job.id] ?? []} />
        </article>
      ))}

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
                  <td>{new Date(entry.ts).toLocaleString()}</td>
                  <td>{entry.actor}</td>
                  <td>{entry.module}</td>
                  <td>{entry.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
