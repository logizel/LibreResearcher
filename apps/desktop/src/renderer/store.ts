import type { Approval, Job, Project } from '@libre/contracts'
import type { ProgressEvent } from '@libre/ui'

const MAX_PROGRESS = 500

/** What the screens know about the open project. */
export interface Workspace {
  project: Project | null
  jobs: Job[]
  approvals: Approval[]
  /** Progress messages by job id, oldest first. */
  progress: Record<string, ProgressEvent[]>
}

export type WorkspaceAction =
  | { type: 'opened'; project: Project | null }
  | { type: 'jobs'; jobs: Job[] }
  | { type: 'approvals'; approvals: Approval[] }
  | { type: 'job'; job: Job }
  | { type: 'approval'; approval: Approval }
  | { type: 'progress'; event: ProgressEvent }

export const emptyWorkspace: Workspace = { project: null, jobs: [], approvals: [], progress: {} }

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item]
}

export function reduceWorkspace(state: Workspace, action: WorkspaceAction): Workspace {
  switch (action.type) {
    case 'opened':
      return { ...emptyWorkspace, project: action.project }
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
