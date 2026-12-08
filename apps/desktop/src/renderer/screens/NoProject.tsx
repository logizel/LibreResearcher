import type { RecentProject } from '@libre/contracts'
import { Button } from '@libre/ui'
import { FolderOpen, MessageSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { AreaIcon, describePath } from '../shell/screens'
import { useAction } from '../useAction'

/**
 * What a research screen shows while no project is open: one calm explanation and the ways to open
 * one, instead of each area's own error and buttons that cannot work yet.
 */
export function NoProject({
  path,
  module,
  onOpened,
  openScreen,
}: {
  path: string
  module: string
  onOpened: () => Promise<void>
  openScreen: (path: string) => void
}) {
  const { error, run } = useAction()
  const [recent, setRecent] = useState<RecentProject[]>([])
  const [busy, setBusy] = useState(false)
  const { title } = describePath(path)

  useEffect(() => {
    window.libre.invoke('project:recent').then(setRecent, () => setRecent([]))
  }, [])

  const open = (dir: string | null) =>
    run(async () => {
      if (dir === null) return
      setBusy(true)
      try {
        await window.libre.invoke('project:open', { dir })
        await onOpened()
      } finally {
        setBusy(false)
      }
    })

  return (
    <section
      aria-label="No project open"
      className="mx-auto flex max-w-xl animate-lr-fade-up flex-col items-center gap-5 py-16 text-center"
    >
      <span className="flex size-12 items-center justify-center rounded-2xl border border-border bg-muted text-foreground [&_svg]:size-5">
        <AreaIcon module={module} path={path} />
      </span>
      <div className="flex flex-col gap-1.5">
        <h1 className="m-0 text-xl font-semibold tracking-tight">{title} needs a project</h1>
        <p className="m-0 text-sm leading-relaxed text-muted-foreground">
          Everything here belongs to one research project: its papers, ideas, draft and experiments.
          Open a project, or tell the Assistant a new topic.
        </p>
      </div>
      <ErrorNote message={error} />
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={() => openScreen('/assistant')} disabled={busy}>
          <MessageSquare aria-hidden />
          Start a new project
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const dir = await window.libre.invoke('project:pickDir')
              if (dir !== null) await open(dir)
            })
          }
        >
          <FolderOpen aria-hidden />
          Open a folder…
        </Button>
      </div>
      {recent.length > 0 && (
        <div className="flex w-full flex-col gap-2 pt-2">
          <span className="text-2xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Recent projects
          </span>
          <ul className="m-0 flex list-none flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card p-0 text-left">
            {recent.slice(0, 5).map((r) => (
              <li key={r.dir}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open(r.dir)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/50 disabled:opacity-50"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold">
                    {(r.name.trim().charAt(0) || '?').toUpperCase()}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{r.name}</span>
                    <span className="truncate font-mono text-2xs text-muted-foreground">
                      {r.dir}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">Open</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
