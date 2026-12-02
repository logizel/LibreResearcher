import type { Approval, Job, Project } from '@libre/contracts'
import type { ProgressEvent } from '@libre/ui'

const MAX_PROGRESS = 500

/** What the screens know about the open project. */
export interface Workspace {
  project: Project | null
  /** Why no project is open any more, if that was not the researcher's doing. */
  closedReason: string | null
  jobs: Job[]
  approvals: Approval[]
  /** Progress messages by job id, oldest first. */
  progress: Record<string, ProgressEvent[]>
}

export type WorkspaceAction =
  | { type: 'opened'; project: Project | null; reason?: string }
  | { type: 'jobs'; jobs: Job[] }
  | { type: 'approvals'; approvals: Approval[] }
  | { type: 'job'; job: Job }
  | { type: 'approval'; approval: Approval }
  | { type: 'progress'; event: ProgressEvent }

export const emptyWorkspace: Workspace = {
  project: null,
  closedReason: null,
  jobs: [],
  approvals: [],
  progress: {},
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item]
}

export function reduceWorkspace(state: Workspace, action: WorkspaceAction): Workspace {
  switch (action.type) {
    case 'opened':
      // The same project again, after its worker was restarted: keep what is on the screen.
      if (action.project && action.project.id === state.project?.id) {
        return { ...state, project: action.project }
      }
      return {
        ...emptyWorkspace,
        project: action.project,
        closedReason: action.reason ?? null,
      }
    case 'jobs':
      return { ...state, jobs: action.jobs }
    case 'approvals':
      return { ...state, approvals: action.approvals }
    case 'job':
      return { ...state, jobs: upsert(state.jobs, action.job) }
    case 'approval':
      return { ...state, approvals: upsert(state.approvals, action.approval) }
    case 'progress': {
      const { jobId } = action.event
      const log = [...(state.progress[jobId] ?? []), action.event].slice(-MAX_PROGRESS)
      return { ...state, progress: { ...state.progress, [jobId]: log } }
    }
  }
}
