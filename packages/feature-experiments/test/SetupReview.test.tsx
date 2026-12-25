// @vitest-environment jsdom
import type { Approval, ApprovalId, JobId } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SetupReview } from '../src/approvals/SetupReview'
import type { SetupProposal } from '../src/protocol'
import { experimentsUI } from '../src/renderer'

afterEach(cleanup)

const proposal: SetupProposal = {
  source: 'agent',
  gap: { id: 'gap_00000000-0000-4000-8000-000000000001' as never, description: 'Sparse attention' },
  metric: 'accuracy',
  goal: 'maximize',
  python: '3.12.16',
  requirements: ['numpy==2.3.5'],
  limits: { runs: 5, repeats: 5, minutesPerRun: 10, memoryGb: 4, cpus: 2 },
  network: { prepare: true, runs: false },
  files: { 'method.py': 'def run():\n    return 1\n', 'eval.py': 'print(1)\n', 'prepare.py': null },
  data: { files: [{ path: 'train.csv', bytes: 2048 }], totalBytes: 2048 },
  notes: 'Check the split.',
}

const approval = (payload: unknown): Approval => ({
  id: 'apr_1' as ApprovalId,
  jobId: 'job_1' as JobId,
  key: 'setup',
  kind: 'experiment_setup',
  payload,
  status: 'pending',
  response: null,
  createdAt: 1,
  respondedAt: null,
})

describe('SetupReview', () => {
  it('is the experiments view of experiment_setup', () => {
    expect(experimentsUI.approvals?.experiment_setup).toBe(SetupReview)
  })

  it('shows what gets locked and the scripts, then approves', () => {
    const onRespond = vi.fn()
    render(<SetupReview approval={approval(proposal)} onRespond={onRespond} />)
    expect(screen.getByText('maximize accuracy')).toBeTruthy()
    expect(screen.getByText('1 file, 2.0 KB')).toBeTruthy()
    expect(screen.getByText('Check the split.')).toBeTruthy()
    // prepare.py is null, so only two script tabs.
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['method.py', 'eval.py'])
    fireEvent.click(screen.getByRole('tab', { name: 'eval.py' }))
    expect(screen.getByText(/Scores each run/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Approve and run the baseline' }))
    expect(onRespond).toHaveBeenCalledWith({ decision: 'approved' })
  })

  it('shows the conditions of a comparison, its check, and that the scripts were not tried', () => {
    const settings = (...lrs: number[]) => lrs.map((lr) => ({ lr }))
    render(
      <SetupReview
        approval={approval({
          ...proposal,
          design: 'compare',
          question: 'Does Adam shorten the delay?',
          conditions: [
            { name: 'GD', settings: settings(1, 10) },
            { name: 'Adam', settings: settings(0.01, 0.03) },
          ],
          sanity: { metric: 'val_accuracy', op: '>=', value: 0.9 },
          trial: { ok: false, message: 'The scripts were not tried.' },
        } satisfies SetupProposal)}
        onRespond={vi.fn()}
      />,
    )
    expect(screen.getByText('Does Adam shorten the delay?')).toBeTruthy()
    expect(screen.getByText(/lr=0.01.*lr=0.03/)).toBeTruthy()
    expect(screen.getByText('val_accuracy >= 0.9')).toBeTruthy()
    expect(screen.getByText('The scripts were not tried.')).toBeTruthy()
    expect(screen.queryByText('Changes per job')).toBeNull()
    expect(screen.getByRole('button', { name: 'Approve and run the comparison' })).toBeTruthy()
  })

  it('rejects with the researcher’s reason', () => {
    const onRespond = vi.fn()
    render(<SetupReview approval={approval(proposal)} onRespond={onRespond} />)
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Why not' }), {
      target: { value: 'Use the 2023 split' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Reject the setup' }))
    expect(onRespond).toHaveBeenCalledWith({ decision: 'rejected', reason: 'Use the 2023 split' })
  })

  it('sends an edited setup when the metric or the goal changes', () => {
    const onRespond = vi.fn()
    render(<SetupReview approval={approval(proposal)} onRespond={onRespond} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Metric key' }), {
      target: { value: 'f1' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Goal' }), {
      target: { value: 'minimize' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Approve my changes and run the baseline' }))
    expect(onRespond).toHaveBeenCalledWith({
      decision: 'edited',
      value: { ...proposal, metric: 'f1', goal: 'minimize' },
    })
  })

  it('does not approve a metric key the job would refuse', () => {
    render(<SetupReview approval={approval(proposal)} onRespond={() => {}} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Metric key' }), {
      target: { value: 'my metric!' },
    })
    expect(screen.getByRole('alert').textContent).toMatch(/metric/)
    expect(
      (screen.getByRole('button', { name: /Approve my changes/ }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('shows nothing for a payload of another shape', () => {
    const { container } = render(<SetupReview approval={approval({})} onRespond={() => {}} />)
    expect(container.innerHTML).toBe('')
  })
})
