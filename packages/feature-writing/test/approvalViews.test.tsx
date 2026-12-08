// @vitest-environment jsdom
import type { Approval, ApprovalId, JobId } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActOnPoints, readPointsPayload, SignOff } from '../src/approvals/WritingApprovals'
import { writingUI } from '../src/renderer'

afterEach(cleanup)

const approval = (over: Partial<Approval>): Approval => ({
  id: 'apr_1' as ApprovalId,
  jobId: 'job_1' as JobId,
  key: 'act',
  kind: 'generic',
  payload: {},
  status: 'pending',
  response: null,
  createdAt: 1,
  respondedAt: null,
  ...over,
})

const points = {
  title: 'Which review points should be acted on?',
  pointIds: ['p1'],
  points: [
    { id: 'p1', reviewer: 'Area chair', text: 'Add a baseline', sendTo: 'experiment' },
    { id: 'p2', reviewer: 'Reviewer 2', text: 'Cite more recent work', sendTo: 'research' },
  ],
}

describe('writing approval views', () => {
  it('are registered for review points and the submission', () => {
    expect(writingUI.approvals?.generic).toBe(ActOnPoints)
    expect(writingUI.approvals?.submission).toBe(SignOff)
  })

  it('reads the review payload', () => {
    expect(readPointsPayload(points).suggested).toEqual(['p1'])
    expect(readPointsPayload({ points: [{ id: 1 }] }).points).toEqual([])
  })

  it('ticks the area chair’s points and sends the picked ones', () => {
    const onRespond = vi.fn()
    render(<ActOnPoints approval={approval({ payload: points })} onRespond={onRespond} />)
    expect(screen.getByText('New experiment')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Cite more recent work/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Act on 2 points' }))
    expect(onRespond).toHaveBeenCalledWith({
      decision: 'approved',
      value: { pointIds: ['p1', 'p2'] },
    })
  })

  it('leaves other generic approvals to the JSON card', () => {
    const { container } = render(
      <ActOnPoints approval={approval({ key: 'other', payload: points })} onRespond={() => {}} />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('signs off only after the statement is ticked', () => {
    const onRespond = vi.fn()
    const payload = {
      title: 'Export "P" for ACL',
      formats: ['docx', 'pdf'],
      statement: 'I take responsibility.',
      checks: [
        { check: 'claim', ok: true },
        { check: 'doi', ok: true },
      ],
    }
    render(
      <SignOff
        approval={approval({ kind: 'submission', key: 'submission', payload })}
        onRespond={onRespond}
      />,
    )
    expect(screen.getByText('Claims supported')).toBeTruthy()
    const signOff = screen.getByRole('button', { name: 'Sign off and export' }) as HTMLButtonElement
    expect(signOff.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'I take responsibility.' }))
    fireEvent.click(signOff)
    expect(onRespond).toHaveBeenCalledWith({ decision: 'approved' })
  })
})
