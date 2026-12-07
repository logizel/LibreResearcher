import type { Approval, Job, JobId, Project } from '@libre/contracts'
import {
  type ProgressEvent,
  SidebarBody,
  SidebarButton,
  SidebarCount,
  SidebarFooter,
  SidebarLink,
  SidebarSection,
  type Status,
  StatusDot,
} from '@libre/ui'
import type { MouseEvent, ReactNode } from 'react'
import { ProjectSwitcher } from './ProjectSwitcher'
import { AreaIcon, appScreens, areaLabel, areaLinks, jobTitle } from './screens'
import { ThemeMenu } from './ThemeMenu'

const LIVE: Job['status'][] = ['queued', 'running', 'waiting_approval']

export interface ShellSidebarProps {
  project: Project | null
  jobs: Job[]
  pending: Approval[]
  progress: Record<string, ProgressEvent[]>
  needsSetup: boolean
  selectedJob: JobId | null
  open: (path: string) => void
  showJob: (id: JobId) => void
  onProjectOpened: () => Promise<void>
}

/** The left sidebar: the project, the app's screens, the research areas and the running agents. */
export function ShellSidebar({
  project,
  jobs,
  pending,
  progress,
  needsSetup,
  selectedJob,
  open,
  showJob,
  onProjectOpened,
}: ShellSidebarProps) {
  const live = jobs.filter((j) => LIVE.includes(j.status))
  const waitingJobs = new Set(pending.map((a) => a.jobId))

  // A sidebar link opens its screen in a tab, instead of replacing the active tab.
  const link = (path: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault()
    open(path)
  }

  const areaStatus = (module: string): Status | null => {
    const mine = live.filter((j) => j.module === module)
    if (mine.some((j) => waitingJobs.has(j.id) || j.status === 'waiting_approval')) {
      return 'attention'
    }
    if (mine.some((j) => j.status === 'running' || j.status === 'queued')) return 'running'
    return null
  }

  const own = (path: keyof typeof appScreens, trailing?: ReactNode) => {
    const { title, Icon } = appScreens[path]
    return (
      <SidebarLink
        to={path}
        onClick={link(path)}
        icon={<Icon aria-hidden />}
        label={title}
        trailing={trailing}
      />
    )
  }

  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
      <SidebarBody>
        <div className="flex flex-col gap-px">
          <ProjectSwitcher project={project} onOpened={onProjectOpened} openScreen={open} />
          {own('/assistant', needsSetup ? <StatusDot status="attention" className="mr-1" /> : null)}
          {own('/projects')}
          {own(
            '/approvals',
            pending.length > 0 ? (
              <SidebarCount tone="attention">{pending.length}</SidebarCount>
            ) : null,
          )}
          {own('/jobs', live.length > 0 ? <SidebarCount>{live.length}</SidebarCount> : null)}
        </div>

        <SidebarSection title="Research">
          {areaLinks.map((a) => {
            const status = areaStatus(a.module)
            return (
              <SidebarLink
                key={a.path}
                to={a.path}
                onClick={link(a.path)}
                icon={<AreaIcon module={a.module} />}
                label={a.label}
                trailing={status && <StatusDot status={status} className="mr-1" />}
              />
            )
          })}
        </SidebarSection>

        <SidebarSection title="Agents">
          {live.length === 0 ? (
            <p className="m-0 px-2 py-1 text-xs text-sidebar-muted">
              {project ? 'No agents running.' : 'Open a project to start agents.'}
            </p>
          ) : (
            [...live].reverse().map((job) => (
              <SidebarButton
                key={job.id}
                active={selectedJob === job.id}
                onClick={() => showJob(job.id)}
                icon={
                  <span className="flex size-4 items-center justify-center">
                    <StatusDot
                      status={
                        waitingJobs.has(job.id) || job.status === 'waiting_approval'
                          ? 'attention'
                          : job.status === 'queued'
                            ? 'idle'
                            : 'running'
                      }
                    />
                  </span>
                }
                label={jobTitle(job.type)}
                detail={progress[job.id]?.at(-1)?.message ?? areaLabel(job.module)}
              />
            ))
          )}
        </SidebarSection>
      </SidebarBody>
      <SidebarFooter>
        <div className="min-w-0 flex-1">{own('/settings')}</div>
        <ThemeMenu />
      </SidebarFooter>
    </nav>
  )
}
