import type { Approval } from '@libre/contracts'
import { ApprovalCard } from '@libre/ui'
import { useState } from 'react'
import { APPROVAL_TITLES } from './assistant/logic'

/**
 * Under an area's own approval view: a link that shows the whole proposal, to read it all or edit
 * it before answering. The Inbox and the activity panel both use it.
 */
export function RawProposal({
  approval,
  onRespond,
}: {
  approval: Approval
  onRespond: Parameters<typeof ApprovalCard>[0]['onRespond']
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="self-start text-xs text-muted-foreground hover:text-foreground"
      >
        {open ? 'Hide the details' : 'Everything, or edit'}
      </button>
      {open && (
        <ApprovalCard
          approval={approval}
          onRespond={onRespond}
          title={APPROVAL_TITLES[approval.kind]}
        />
      )}
    </>
  )
}
