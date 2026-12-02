import type { Approval, ApprovalId } from '@libre/contracts'
import { type ApprovalAnswer, ApprovalCard } from '@libre/ui'
import { useRef } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'

export function Approvals({ pending }: { pending: Approval[] }) {
  const { error, run } = useAction()
  // A double click must not send a second answer.
  const sending = useRef(new Set<ApprovalId>())

  const respond = (id: ApprovalId, answer: ApprovalAnswer) => {
    if (sending.current.has(id)) return
    sending.current.add(id)
    void run(async () => {
      try {
        await window.libre.invoke('approvals:respond', { ...answer, id })
      } finally {
        sending.current.delete(id)
      }
    })
  }

  return (
    <section className="app-screen">
      <h1>Approvals</h1>
      <ErrorNote message={error} />
      {pending.length === 0 && <p>Nothing is waiting for you.</p>}
      {pending.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          onRespond={(answer) => respond(approval.id, answer)}
        />
      ))}
    </section>
  )
}
