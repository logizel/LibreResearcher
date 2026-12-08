import type { Project, ProjectCreateRequest, RecentProject } from '@libre/contracts'
import { Button, cn, PageHeader } from '@libre/ui'
import { FolderOpen } from 'lucide-react'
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
    <section className="flex flex-col gap-8">
      <PageHeader
        title="Projects"
        description={project ? `Open now: ${project.name}` : 'No project is open.'}
        actions={
          <Button onClick={pickAndOpen} disabled={busy}>
            <FolderOpen aria-hidden />
            Open a folder…
          </Button>
        }
      />
      <ErrorNote message={error} />
      <ErrorNote message={closedReason} />
      <ErrorNote message={planError} />

      {recent.length > 0 && (
        <section aria-label="Recent projects" className="flex flex-col gap-3">
          <h2 className="m-0 text-sm font-semibold">Recent</h2>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
            {recent.map((r) => {
              const current = project !== null && project.name === r.name
              return (
                <li key={r.dir}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => open(r.dir)}
                    className={cn(
                      'group flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/30 disabled:opacity-60',
                      current ? 'border-primary/40 ring-2 ring-primary/10' : 'border-border',
                    )}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
                      {(r.name.trim().charAt(0) || '?').toUpperCase()}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">{r.name}</span>
                      <span className="truncate font-mono text-2xs text-muted-foreground">
                        {r.dir}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground group-hover:text-foreground">
                      {current ? 'Reopen' : 'Open'}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section
        aria-label="New project"
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
      >
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-sm font-semibold">New project</h2>
          <p className="m-0 text-sm text-muted-foreground">
            A new project starts with the planner: it drafts a research brief and search queries for
            your topic, and asks you to approve them in the Assistant and the Inbox.
          </p>
        </div>
        <ProjectForm busy={busy} submitLabel="Create project" onSubmit={create} />
      </section>
    </section>
  )
}
