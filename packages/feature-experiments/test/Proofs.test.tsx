// @vitest-environment jsdom
import type { Approval, ApprovalId, JobId, LibreApi } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StatementReview } from '../src/approvals/StatementReview'
import type { ProofSummary, StatementPayload } from '../src/protocol'
import { experimentsUI } from '../src/renderer'
import { Proofs } from '../src/screens/Proofs'

afterEach(cleanup)

const payload: StatementPayload = {
  statement: 'theorem t (n : ℕ) : n + 0 = n',
  theorem: 't',
  claim: 'Adding zero changes nothing.',
  note: 'Read it as carefully as the paper.',
}

const approval = (value: unknown): Approval => ({
  id: 'apr_1' as ApprovalId,
  jobId: 'job_1' as JobId,
  key: 'statement',
  kind: 'theorem',
  payload: value,
  status: 'pending',
  response: null,
  createdAt: 1,
  respondedAt: null,
})

describe('StatementReview', () => {
  it('is the experiments view of a theorem approval', () => {
    expect(experimentsUI.approvals?.theorem).toBe(StatementReview)
  })

  it('shows the sentence next to the Lean statement, then approves', () => {
    const onRespond = vi.fn()
    render(<StatementReview approval={approval(payload)} onRespond={onRespond} />)
    expect(screen.getByText(/Adding zero changes nothing/)).toBeTruthy()
    expect(screen.getByText(payload.note)).toBeTruthy()
    expect(screen.getByLabelText(/^Lean statement/)).toHaveProperty('value', payload.statement)
    fireEvent.click(screen.getByRole('button', { name: 'Approve and look for a proof' }))
    expect(onRespond).toHaveBeenCalledWith({ decision: 'approved' })
  })

  it('shows what an independent reader says the Lean text means', () => {
    render(
      <StatementReview
        approval={approval({
          ...payload,
          writtenBy: 'model-x',
          readBack: 'For every n, n + 0 is n.',
        })}
        onRespond={vi.fn()}
      />,
    )
    expect(screen.getByText(/For every n, n \+ 0 is n/)).toBeTruthy()
    expect(screen.getByText(/model-x/)).toBeTruthy()
  })

  it('sends an edited statement, and refuses one that Lean could not check honestly', () => {
    const onRespond = vi.fn()
    render(<StatementReview approval={approval(payload)} onRespond={onRespond} />)
    const box = screen.getByLabelText(/^Lean statement/)
    fireEvent.change(box, { target: { value: 'axiom a : False\ntheorem t : False' } })
    expect(screen.getByRole('alert').textContent).toMatch(/declares an axiom/)
    const approve = screen.getByRole('button', { name: /^Approve my changes/ })
    expect(approve).toHaveProperty('disabled', true)

    fireEvent.change(box, { target: { value: 'theorem t (n : ℕ) : 0 + n = n' } })
    fireEvent.click(approve)
    expect(onRespond).toHaveBeenCalledWith({
      decision: 'edited',
      value: { ...payload, statement: 'theorem t (n : ℕ) : 0 + n = n' },
    })
  })
})

const proof = (over: Partial<ProofSummary>): ProofSummary => ({
  ...(fixtures.proofs[0] as ProofSummary),
  claim: null,
  jobId: 'job_1',
  createdAt: 1,
  ...over,
})

function installApi(answers: Record<string, unknown>) {
  const enqueued: unknown[] = []
  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    if (channel === 'jobs:enqueue') {
      enqueued.push(arg)
      return {}
    }
    if (channel !== 'feature:call') return []
    const { name } = arg as { name: string }
    if (!(name in answers)) throw new Error(`Unexpected query ${name}`)
    return answers[name]
  })
  window.libre = { invoke: invoke as unknown as LibreApi['invoke'], on: () => () => {} }
  return enqueued
}

describe('the proofs section', () => {
  it('starts a proof of a statement, with the researcher’s own proof when there is one', async () => {
    const enqueued = installApi({ 'proofs.list': [] })
    render(<Proofs dockerReady />)
    fireEvent.click(await screen.findByRole('button', { name: 'Prove a theorem' }))
    fireEvent.change(screen.getByLabelText(/^Lean statement/), {
      target: { value: payload.statement },
    })
    fireEvent.change(screen.getByLabelText(/What it says in plain English/), {
      target: { value: 'Adding zero changes nothing.' },
    })
    fireEvent.change(screen.getByLabelText(/Your own proof/), { target: { value: 'by simp' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() =>
      expect(enqueued).toEqual([
        {
          module: 'experiments',
          type: 'experiments.prove',
          input: {
            statement: payload.statement,
            claim: 'Adding zero changes nothing.',
            proof: 'by simp',
          },
        },
      ]),
    )
  })

  it('lets the prover write the statement from a sentence alone', async () => {
    const enqueued = installApi({ 'proofs.list': [] })
    render(<Proofs dockerReady />)
    fireEvent.click(await screen.findByRole('button', { name: 'Prove a theorem' }))
    expect(screen.getByRole('button', { name: 'Start' })).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByLabelText(/What it says in plain English/), {
      target: { value: 'Adding zero changes nothing.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() =>
      expect(enqueued).toMatchObject([{ input: { claim: 'Adding zero changes nothing.' } }]),
    )
  })

  it('says what is wrong with a statement before it starts', async () => {
    installApi({ 'proofs.list': [] })
    render(<Proofs dockerReady />)
    fireEvent.click(await screen.findByRole('button', { name: 'Prove a theorem' }))
    fireEvent.change(screen.getByLabelText(/^Lean statement/), { target: { value: '1 + 1 = 2' } })
    expect(screen.getByRole('alert').textContent).toMatch(/needs a theorem to prove/)
    expect(screen.getByRole('button', { name: 'Start' })).toHaveProperty('disabled', true)
  })

  it('needs Docker', async () => {
    installApi({ 'proofs.list': [] })
    render(<Proofs dockerReady={false} />)
    expect(await screen.findByRole('button', { name: 'Prove a theorem' })).toHaveProperty(
      'disabled',
      true,
    )
  })

  it('says that a search stopped when its job is no longer running', async () => {
    installApi({ 'proofs.list': [proof({ status: 'checking', proof: null, attempts: 0 })] })
    render(<Proofs dockerReady />)
    expect(await screen.findByText('Stopped')).toBeTruthy()
    expect(screen.queryByText('Looking for a proof')).toBeNull()
  })

  it('tells a proved theorem from one without a proof, and shows the attempts with Lean’s errors', async () => {
    installApi({
      'proofs.list': [
        proof({ axioms: ['propext'], claim: 'Adding zero changes nothing.' }),
        proof({ ...(fixtures.proofs[1] as ProofSummary) }),
      ],
      'proof.attempts': [
        {
          seq: 1,
          proof: 'by omega',
          verified: false,
          reason: 'Lean could not compile the proof.',
          errors: 'unsolved goals',
          proposedBy: { providerId: 'p', modelId: 'model-x' },
          durationMs: 61_000,
        },
      ],
    })
    render(<Proofs dockerReady />)
    const [good, bad] = await screen.findAllByRole('article')
    expect(within(good as HTMLElement).getByText('Proved')).toBeTruthy()
    expect(good?.textContent).toContain('propext')
    expect(good?.textContent).toContain('Lean 4.37.1')
    expect(good?.textContent).toContain('by simp')
    expect(within(bad as HTMLElement).getByText('No proof found')).toBeTruthy()
    // Not finding a proof says nothing about the theorem.
    expect(bad?.textContent).toMatch(/does not mean that the theorem is false/)

    fireEvent.click(within(bad as HTMLElement).getByRole('button', { name: /attempts/ }))
    await waitFor(() => {
      expect(bad?.textContent).toContain('unsolved goals')
      expect(bad?.textContent).toContain('model-x')
    })
  })
})
