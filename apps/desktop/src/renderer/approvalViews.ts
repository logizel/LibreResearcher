import type { Approval, ApprovalViewProps, FeatureUI, Job } from '@libre/contracts'
import type { ComponentType } from 'react'
import { uiModules } from '../modules.ui'

/**
 * The view an area gave for this approval (`FeatureUI.approvals`): the one of the module that owns
 * the approval's job. If the job is not known, the only module with a view for that kind.
 */
export function approvalView(
  approval: Approval,
  jobs: Job[],
  modules: FeatureUI[] = uiModules,
): ComponentType<ApprovalViewProps> | null {
  const owner = jobs.find((j) => j.id === approval.jobId)?.module
  if (owner) return modules.find((m) => m.id === owner)?.approvals?.[approval.kind] ?? null
  const views = modules.flatMap((m) => {
    const view = m.approvals?.[approval.kind]
    return view ? [view] : []
  })
  return views.length === 1 ? (views[0] ?? null) : null
}
