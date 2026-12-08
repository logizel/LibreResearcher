import type { Project, RecentProject } from '@libre/contracts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@libre/ui'
import { Check, ChevronsUpDown, FolderOpen, FolderPlus, List } from 'lucide-react'
import { useState } from 'react'

/** The open project's name at the top of the sidebar; a menu to switch to another. */
export function ProjectSwitcher({
  project,
  onOpened,
  openScreen,
}: {
  project: Project | null
  onOpened: () => Promise<void>
  openScreen: (path: string) => void
}) {
  const [recent, setRecent] = useState<RecentProject[]>([])

  const open = async (dir: string) => {
    try {
      await window.libre.invoke('project:open', { dir })
    } catch {
      // The Projects screen shows why a project did not open.
      openScreen('/projects')
    } finally {
      await onOpened()
    }
  }

  const pick = async () => {
    const dir = await window.libre.invoke('project:pickDir')
    if (dir !== null) await open(dir)
  }

  const initial = (project?.name.trim().charAt(0) || '?').toUpperCase()

  return (
    <DropdownMenu
      onOpenChange={(isOpen) => {
        if (isOpen) window.libre.invoke('project:recent').then(setRecent, () => setRecent([]))
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-10 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left outline-none transition-colors hover:bg-sidebar-accent/70 focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-foreground text-xs font-semibold text-background">
            {initial}
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-[13px] font-semibold">
              {project?.name ?? 'No project open'}
            </span>
            <span className="truncate text-2xs text-sidebar-muted">
              {project ? 'Research project' : 'Open or create one'}
            </span>
          </span>
          <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-sidebar-muted" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {recent.length > 0 && (
          <>
            <DropdownMenuLabel>Recent projects</DropdownMenuLabel>
            {recent.slice(0, 8).map((r, i) => {
              // The open project is always first in the recent list.
              const current = i === 0 && project?.name === r.name
              return (
                <DropdownMenuItem
                  key={r.dir}
                  onSelect={() => (current ? undefined : void open(r.dir))}
                  title={r.dir}
                  aria-current={current ? 'true' : undefined}
                >
                  <FolderOpen />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  {current && <Check aria-label="Open now" className="ml-auto text-success" />}
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => void pick()}>
          <FolderOpen />
          Open folder…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openScreen('/projects')}>
          <FolderPlus />
          New project…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openScreen('/projects')}>
          <List />
          All projects
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
