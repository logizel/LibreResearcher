import type { Project, ProjectCreateRequest, RecentProject } from '@libre/contracts'
import { Button } from '@libre/ui'
import { useEffect, useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { createProject, planNotStarted } from '../setup'
import { useAction } from '../useAction'
import { ProjectForm } from './ProjectForm'

export function Projects({
  project,
  closedReason,
  onOpened,
}: {
  project: Project | null
  closedReason: string | null
  onOpened: () => Promise<void>
}) {
  const { error, run } = useAction()
  const [busy, setBusy] = useState(false)
  const [recent, setRecent] = useState<RecentProject[]>([])
  const [planError, setPlanError] = useState<string | null>(null)

  useEffect(() => {
    window.libre.invoke('project:recent').then(setRecent, () => setRecent([]))
  }, [])

  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      setPlanError(null)
      setBusy(true)
      try {
        await action()
      } finally {
        // Also after an error: the project that was open before may have changed.
        setBusy(false)
        await onOpened()
        setRecent(await window.libre.invoke('project:recent'))
      }
    })

  const open = (folder: string) =>
    change(() => window.libre.invoke('project:open', { dir: folder }))

  const pickAndOpen = () =>
    run(async () => {
      const folder = await window.libre.invoke('project:pickDir')
      if (folder !== null) await open(folder)
    })

  const create = (req: ProjectCreateRequest) =>
    change(async () => {
      const { plan } = await createProject(req)
      if (!plan.ok) {
        setPlanError(planNotStarted(plan.error))
      }
    })

  return (
    <section className="app-screen">
      <h1>Projects</h1>
      <ErrorNote message={error} />
      <ErrorNote message={closedReason} />
      <ErrorNote message={planError} />
      <p>{project ? `Open now: ${project.name}` : 'No project is open.'}</p>

      <h2>Open a project</h2>
      <Button onClick={pickAndOpen} disabled={busy}>
        Choose folder…
      </Button>
      {recent.length > 0 && (
        <ul className="app-list">
          {recent.map((r) => (
            <li key={r.dir}>
              <Button onClick={() => open(r.dir)} disabled={busy}>
                {r.name}
              </Button>
              <span className="app-muted">{r.dir}</span>
            </li>
          ))}
        </ul>
      )}

      <h2>New project</h2>
      <p className="app-muted">
        A new project starts with the planner: it drafts a research brief and search queries for
        your topic, and asks you to approve them in Approvals.
      </p>
      <ProjectForm busy={busy} submitLabel="Create project" onSubmit={create} />
    </section>
  )
}
