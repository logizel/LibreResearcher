// @vitest-environment jsdom
import type { IpcEvents, Job, JobId, LibreApi, SectionId } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaimInserter } from '../src/editor/ClaimInserter'
import type { PersistedCheckResult } from '../src/screens/VerificationInspector'
import { WritingWorkspace } from '../src/screens/WritingWorkspace'

const SEC_1 = 'sec_00000000-0000-4000-8000-000000000001' as SectionId
const CLM_1 = 'clm_00000000-0000-4000-8000-000000000001'
const JOB_1 = 'job_00000000-0000-4000-8000-000000000001' as JobId

interface TestClaim {
  id: string
  sectionId: SectionId
  text: string
  passageIds: string[]
  runIds: string[]
  proofIds?: string[]
  status: 'unchecked' | 'supported' | 'unsure' | 'failed'
}

function createFakeEnv(opts: {
  claim: TestClaim
  checkResults?: PersistedCheckResult[]
  enqueueImpl?: (req: unknown) => Promise<Job>
}) {
  let claim = structuredClone(opts.claim)
  let checkResults = structuredClone(opts.checkResults ?? [])
  let jobs: Job[] = []
  const listeners = new Map<string, Set<(payload: never) => void>>()
  const enqueueCalls: unknown[] = []
  let getSectionCount = 0

  const emit = <K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]) =>
    act(async () => {
      for (const cb of listeners.get(channel) ?? []) cb(payload as never)
    })

  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    if (channel === 'jobs:list') return jobs
    if (channel === 'jobs:enqueue') {
      enqueueCalls.push(arg)
      if (opts.enqueueImpl) return opts.enqueueImpl(arg)
      const created: Job = {
        id: JOB_1,
        parentJobId: null,
        module: 'writing',
        type: 'writing.verifyClaim',
        status: 'queued',
        input: (arg as { input: unknown }).input,
        checkpoint: null,
        attempts: 0,
        steps: 0,
        error: null,
        createdAt: 100,
        updatedAt: 100,
      }
      jobs = [...jobs, created]
      queueMicrotask(() => {
        for (const cb of listeners.get('jobs:updated') ?? []) cb(created as never)
      })
      return created
    }
    if (channel !== 'feature:call') return []
    const { name } = arg as { name: string }
    switch (name) {
      case 'sections.list':
        return [
          {
            id: SEC_1,
            title: 'Results',
            order: 1,
            gapId: null,
            createdAt: 100,
            updatedAt: 100,
            latestVersion: 1,
            claimCount: 1,
          },
        ]
      case 'sections.get':
        getSectionCount++
        return {
          section: {
            id: SEC_1,
            title: 'Results',
            order: 1,
            gapId: null,
            createdAt: 100,
            updatedAt: 100,
          },
          latestVersion: {
            sectionId: SEC_1,
            version: 1,
            doc: {
              type: 'doc',
              content: [
                {
                  type: 'claimBlock',
                  attrs: {
                    claimId: claim.id,
                    text: claim.text,
                    passageIds: claim.passageIds,
                    runIds: claim.runIds,
                    proofIds: claim.proofIds,
                    status: claim.status,
                  },
                },
              ],
            },
            createdAt: 100,
          },
          versions: [
            {
              sectionId: SEC_1,
              version: 1,
              doc: { type: 'doc', content: [] },
              createdAt: 100,
            },
          ],
          claims: [claim],
          checkResults,
        }
      case 'claims.evidence':
        return {
          papers: fixtures.papers,
          passages: fixtures.passages.filter((p) => !p.hiddenTextFlag),
          runs: fixtures.runs,
          proofs: fixtures.proofs,
        }
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  })

  window.libre = {
    invoke: invoke as unknown as LibreApi['invoke'],
    on(channel, cb) {
      const set = listeners.get(channel) ?? new Set()
      listeners.set(channel, set)
      set.add(cb as never)
      return () => set.delete(cb as never)
    },
  }

  return {
    enqueueCalls,
    getSectionCount: () => getSectionCount,
    setClaimAndChecks(nextClaim: TestClaim, nextChecks: PersistedCheckResult[]) {
      claim = nextClaim
      checkResults = nextChecks
    },
    async pushJobUpdate(job: Job) {
      jobs = jobs.some((j) => j.id === job.id)
        ? jobs.map((j) => (j.id === job.id ? job : j))
        : [...jobs, job]
      await emit('jobs:updated', job)
    },
    async pushProgress(jobId: JobId, message: string) {
      await emit('jobs:progress', { jobId, message })
    },
  }
}

afterEach(cleanup)

function renderWorkspace() {
  return render(
    <MemoryRouter>
      <WritingWorkspace />
    </MemoryRouter>,
  )
}

describe('writing verification UI', () => {
  it('enqueues writing.verifyClaim, prevents duplicate clicks, shows job states and progress, and refreshes on completion', async () => {
    let resolveEnqueue: ((job: Job) => void) | null = null
    const baseJob: Job = {
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'queued',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 0,
      steps: 0,
      error: null,
      createdAt: 100,
      updatedAt: 100,
    }

    const env = createFakeEnv({
      claim: {
        id: CLM_1,
        sectionId: SEC_1,
        text: 'The model "achieves 28.4 BLEU".',
        passageIds: [fixtures.passages[1].id],
        runIds: [],
        status: 'unchecked',
      },
      enqueueImpl: () =>
        new Promise<Job>((resolve) => {
          resolveEnqueue = resolve
        }),
    })

    renderWorkspace()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: `Verify claim ${CLM_1}` })).toBeTruthy()
    })
    const verifyBtn = screen.getByRole('button', { name: `Verify claim ${CLM_1}` })

    // Rapid double click before enqueue settles sends only one request.
    fireEvent.click(verifyBtn)
    fireEvent.click(verifyBtn)
    expect(env.enqueueCalls).toEqual([
      { module: 'writing', type: 'writing.verifyClaim', input: { claimId: CLM_1 } },
    ])
    expect(verifyBtn.hasAttribute('disabled')).toBe(true)

    await act(async () => {
      resolveEnqueue?.(baseJob)
    })
    await env.pushJobUpdate(baseJob)
    const inspector = screen.getByRole('region', { name: 'Verification inspector' })
    expect(within(inspector).getByText('queued')).toBeTruthy()

    await env.pushJobUpdate({ ...baseJob, status: 'running' })
    await env.pushProgress(JOB_1, 'Running two-family claim verification')
    expect(within(inspector).getByText('running')).toBeTruthy()
    expect(within(inspector).getByText('Running two-family claim verification')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(true)

    const loadsBeforeComplete = env.getSectionCount()
    env.setClaimAndChecks(
      {
        id: CLM_1,
        sectionId: SEC_1,
        text: 'The model "achieves 28.4 BLEU".',
        passageIds: [fixtures.passages[1].id],
        runIds: [],
        status: 'supported',
      },
      [
        {
          id: `${CLM_1}:claim`,
          claimId: CLM_1,
          sectionId: SEC_1,
          check: 'claim',
          ok: true,
          detail: 'Both model families agree the cited passages support the claim.',
          verdicts: [
            {
              model: { providerId: 'oa', modelId: 'gpt-4o' },
              supports: true,
              rationale: 'Confirms 28.4 BLEU.',
            },
            {
              model: { providerId: 'an', modelId: 'claude-3-5-sonnet' },
              supports: true,
              rationale: 'Direct match.',
            },
          ],
          checkedAt: 1_700_000_000_000,
        },
      ],
    )

    await env.pushJobUpdate({ ...baseJob, status: 'succeeded' })

    await waitFor(() => {
      expect(env.getSectionCount()).toBeGreaterThan(loadsBeforeComplete)
      expect(within(inspector).getByText('supported')).toBeTruthy()
    })
    expect(within(inspector).getByText('oa/gpt-4o')).toBeTruthy()
    expect(within(inspector).getByText('an/claude-3-5-sonnet')).toBeTruthy()
    expect(within(inspector).getByText('Confirms 28.4 BLEU.')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(false)

    // Also verify cancelled jobs re-enable Verify without getting stuck running.
    await env.pushJobUpdate({
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'running',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 1,
      steps: 1,
      error: null,
      createdAt: 100,
      updatedAt: 250,
    })
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(true)

    await env.pushJobUpdate({
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'cancelled',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 1,
      steps: 1,
      error: null,
      createdAt: 100,
      updatedAt: 300,
    })
    expect(within(inspector).getByText('cancelled')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(false)
  })

  it('removes a claim block from the editor with its Remove button', async () => {
    createFakeEnv({
      claim: {
        id: CLM_1,
        sectionId: SEC_1,
        text: 'The model "achieves 28.4 BLEU".',
        passageIds: [fixtures.passages[1].id],
        runIds: [],
        status: 'failed',
      },
    })
    const { container } = renderWorkspace()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove claim' })).toBeTruthy()
    })
    expect(container.querySelector(`.ProseMirror [data-claim-id="${CLM_1}"]`)).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove claim' }))
    await waitFor(() => {
      expect(container.querySelector(`.ProseMirror [data-claim-id="${CLM_1}"]`)).toBeNull()
    })
  })

  it('names the theorem a claim cites, and says whether Lean proved it', async () => {
    createFakeEnv({
      claim: {
        id: CLM_1,
        sectionId: SEC_1,
        text: 'Adding zero changes nothing.',
        passageIds: [],
        runIds: [],
        proofIds: fixtures.proofs.map((p) => p.id),
        status: 'failed',
      },
    })
    const { container } = renderWorkspace()
    await waitFor(() => {
      const editor = container.querySelector('.ProseMirror')
      expect(editor?.textContent).toContain('Theorem add_zero_right · proved in Lean')
      expect(editor?.textContent).toContain('Theorem hard · not proved')
    })
    expect(container.querySelector('.wr-claim-card')?.textContent).toContain(
      'Theorem add_zero_right · proved in Lean',
    )
  })

  it('lets a new claim cite a proved theorem on its own, and offers no other', async () => {
    const onInsert = vi.fn()
    render(
      <ClaimInserter runs={[]} proofs={fixtures.proofs} disabled={false} onInsert={onInsert} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Insert claim' }))
    fireEvent.change(screen.getByLabelText('Claim text'), { target: { value: 'n + 0 is n.' } })
    const list = within(screen.getByRole('list', { name: 'Theorems' }))
    expect(list.getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(list.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }))
    expect(onInsert.mock.calls[0]?.[0]).toMatchObject({
      text: 'n + 0 is n.',
      proofIds: [fixtures.proofs[0]?.id],
    })
  })

  it('shows enqueue errors and re-enables verify after failed or cancelled jobs', async () => {
    const env = createFakeEnv({
      claim: {
        id: CLM_1,
        sectionId: SEC_1,
        text: 'Claim text.',
        passageIds: [fixtures.passages[1].id],
        runIds: [],
        status: 'unchecked',
      },
      enqueueImpl: async () => {
        throw new Error('Worker unavailable')
      },
    })

    renderWorkspace()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: `Verify claim ${CLM_1}` })).toBeTruthy()
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Verify claim ${CLM_1}` }))
    })
    expect(screen.getByRole('alert').textContent).toContain('Worker unavailable')
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(false)

    // Simulate a job that fails externally: Verify button must not stay stuck as running.
    await env.pushJobUpdate({
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'running',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 1,
      steps: 1,
      error: null,
      createdAt: 100,
      updatedAt: 100,
    })
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(true)

    await env.pushJobUpdate({
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'failed',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 1,
      steps: 1,
      error: 'Provider error',
      createdAt: 100,
      updatedAt: 200,
    })

    const inspector = screen.getByRole('region', { name: 'Verification inspector' })
    expect(within(inspector).getByText('failed')).toBeTruthy()
    expect(within(inspector).getByText('Provider error')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(false)

    // Also verify cancelled jobs re-enable Verify without getting stuck running.
    await env.pushJobUpdate({
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'running',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 1,
      steps: 1,
      error: null,
      createdAt: 100,
      updatedAt: 250,
    })
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(true)

    await env.pushJobUpdate({
      id: JOB_1,
      parentJobId: null,
      module: 'writing',
      type: 'writing.verifyClaim',
      status: 'cancelled',
      input: { claimId: CLM_1 },
      checkpoint: null,
      attempts: 1,
      steps: 1,
      error: null,
      createdAt: 100,
      updatedAt: 300,
    })
    expect(within(inspector).getByText('cancelled')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: `Verify claim ${CLM_1}` }).hasAttribute('disabled'),
    ).toBe(false)
  })

  it('displays deterministic failures, AI disagreement verdicts, missing settings guidance with /settings link, and [VALUE: verify] markers', async () => {
    createFakeEnv({
      claim: {
        id: CLM_1,
        sectionId: SEC_1,
        text: 'Model scored [VALUE: verify] and "bad quote".',
        passageIds: [fixtures.passages[1].id],
        runIds: [],
        status: 'unsure',
      },
      checkResults: [
        {
          id: `${CLM_1}:claim`,
          claimId: CLM_1,
          sectionId: SEC_1,
          check: 'claim',
          ok: false,
          detail:
            'Two-family claim checker is not ready in Settings: No model is assigned to agent "claimChecker".',
          verdicts: [
            {
              model: { providerId: 'oa', modelId: 'gpt-4o' },
              supports: true,
              rationale: 'Partial support.',
            },
            {
              model: { providerId: 'an', modelId: 'claude-3-5-sonnet' },
              supports: false,
              rationale: 'Missing number.',
            },
          ],
          checkedAt: 1_700_000_000_000,
        },
        {
          id: `${CLM_1}:quote`,
          claimId: CLM_1,
          sectionId: SEC_1,
          check: 'quote',
          ok: false,
          detail: 'Unmatched quotation(s): "bad quote".',
          verdicts: null,
          checkedAt: 1_700_000_000_000,
        },
        {
          id: `${CLM_1}:numbers`,
          claimId: CLM_1,
          sectionId: SEC_1,
          check: 'numbers',
          ok: false,
          detail: 'Untraced number(s): 99.5.',
          verdicts: null,
          checkedAt: 1_700_000_000_000,
        },
      ],
    })

    renderWorkspace()

    await waitFor(() => {
      const box = screen.getByRole('region', { name: 'Verification inspector' })
      expect(within(box).getByText('Exact quotation match')).toBeTruthy()
    })
    const inspector = screen.getByRole('region', { name: 'Verification inspector' })

    expect(within(inspector).getByText('Unmatched quotation(s): "bad quote".')).toBeTruthy()
    expect(within(inspector).getByText('Untraced number(s): 99.5.')).toBeTruthy()
    expect(within(inspector).getByText('Partial support.')).toBeTruthy()
    expect(within(inspector).getByText('Missing number.')).toBeTruthy()
    expect(
      within(inspector).getByText(/Two distinct model families must be configured/i),
    ).toBeTruthy()
    const settingsLink = within(inspector).getByRole('link', { name: 'Open Settings' })
    expect(settingsLink.getAttribute('href')).toBe('/settings')
    expect(within(inspector).getAllByText(/\[VALUE: verify\]/).length).toBeGreaterThanOrEqual(2)
    expect(document.querySelectorAll('mark.wr-verify-value').length).toBeGreaterThanOrEqual(2)
  })
})
