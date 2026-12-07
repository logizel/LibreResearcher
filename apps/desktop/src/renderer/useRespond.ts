import type { ApprovalId } from '@libre/contracts'
import type { ApprovalAnswer } from '@libre/ui'
import { useRef } from 'react'
import { useAction } from './useAction'

/** Sends the researcher's answer to an approval, once, even after a double click. */
export function useRespond(): {
  error: string | null
  respond: (id: ApprovalId, answer: ApprovalAnswer) => void
} {
  const { error, run } = useAction()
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

  return { error, respond }
}
