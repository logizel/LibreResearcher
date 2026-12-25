// @vitest-environment jsdom
import type { Approval, ApprovalId, JobId, LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChooseGap, readGapPayload } from '../src/approvals/ChooseGap'
import { ideasUI } from '../src/renderer'

afterEach(cleanup)

const G1 = 'gap_00000000-0000-4000-8000-000000000001'
const G2 = 'gap_00000000-0000-4000-8000-000000000002'

const approval = (payload: unknown): Approval => ({
  id: 'apr_1' as ApprovalId,
  jobId: 'job_1' as JobId,
  key: 'choose',
  kind: 'chosen_gap',
  payload,
  status: 'pending',
  response: null,
  createdAt: 1,
  respondedAt: null,
})

const payload = {
  gapId: G2,
  gaps: [
    { id: G1, kind: 'contradiction', description: 'Results disagree on long inputs', score: 2.1 },
    { id: G2, kind: 'empty_cell', description: 'Nobody tried low-resource pairs', score: 4.5 },
  ],
}

function fakeApp() {
  window.libre = {
    invoke: vi.fn(async () => ({ gaps: [], debates: [], chosenGapId: null, passages: {} })),
    on: () => () => {},
  } as unknown as LibreApi
}

describe('ChooseGap', () => {
  it('is the ideas view of chosen_gap', () => {
    expect(ideasUI.approvals?.chosen_gap).toBe(ChooseGap)
  })

  it('reads the payload and drops broken gaps', () => {
    const read = readGapPayload({ gapId: G1, gaps: [payload.gaps[0], { id: 3 }] })
    expect(read.gapId).toBe(G1)
    expect(read.gaps.map((g) => g.id)).toEqual([G1])
    expect(readGapPayload(null).gaps).toEqual([])
  })

  it('shows the debate’s pick first and answers with the chosen gap', () => {
    fakeApp()
    const onRespond = vi.fn()
    render(<ChooseGap approval={approval(payload)} onRespond={onRespond} />)
    expect(screen.getByText('Nobody tried low-resource pairs')).toBeTruthy()
    expect(screen.getByText('Score 4.5 of 5')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Alternatives (1)' }))
    fireEvent.click(screen.getByRole('button', { name: /Results disagree/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose this gap' }))
    expect(onRespond).toHaveBeenCalledWith({ decision: 'approved', value: { gapId: G1 } })
  })

  it('says next to a gap that somebody already answered it, or that nobody could check', () => {
    fakeApp()
    const novelty = (verdict: string, summary: string) => ({ novelty: { verdict, summary } })
    const gaps = [
      { ...payload.gaps[0], ...novelty('answered', 'Already answered by Gromov 2023: “…”') },
      { ...payload.gaps[1], ...novelty('not_checked', 'Not checked: no source answered.') },
    ]
    render(<ChooseGap approval={approval({ gapId: G2, gaps })} onRespond={vi.fn()} />)
    expect(screen.getByText('Not checked for earlier work')).toBeTruthy()
    expect(screen.getByText('Not checked: no source answered.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Alternatives (1)' }))
    expect(screen.getByText(/^Already answered: Results disagree/)).toBeTruthy()
  })

  it('can reject every gap', () => {
    fakeApp()
    const onRespond = vi.fn()
    render(<ChooseGap approval={approval(payload)} onRespond={onRespond} />)
    fireEvent.click(screen.getByRole('button', { name: 'None of these' }))
    expect(onRespond).toHaveBeenCalledWith(expect.objectContaining({ decision: 'rejected' }))
  })
})
