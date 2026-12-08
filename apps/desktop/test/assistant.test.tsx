// @vitest-environment jsdom
import type {
  Approval,
  ApprovalId,
  Job,
  JobId,
  LibreApi,
  Project,
  ProjectId,
} from '@libre/contracts'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Assistant } from '../src/renderer/assistant/Assistant'
import {
  answeredText,
  approvalTitle,
  buildThread,
  COMMANDS,
  nameFromTopic,
  nextStep,
  type ProjectState,
  parseLine,
} from '../src/renderer/assistant/logic'
import { emptyWorkspace, type Workspace } from '../src/renderer/store'

const project: Project = {
  id: 'prj_00000000-0000-4000-8000-000000000001' as ProjectId,
  name: 'Sparse attention',
  topic: 'sparse attention for long documents',
  venue: 'ACL',
  yearFrom: 2021,
  yearTo: 2025,
  createdAt: 1,
}

const base: ProjectState = {
  topic: 'sparse attention',
  venue: 'ACL',
  yearFrom: 2021,
  yearTo: 2025,
  papers: 0,
  screened: 0,
  included: 0,
  evidence: 0,
  gaps: 0,
  chosenGapId: null,
  sections: 0,
  reviews: 0,
  checks: null,
}

let n = 0
const job = (over: Partial<Job>): Job => ({
  id: `job_${n++}` as JobId,
  parentJobId: null,
  module: 'literature',
  type: 'literature.plan',
  status: 'succeeded',
  input: {},
  checkpoint: null,
  attempts: 1,
  steps: 1,
  error: null,
  createdAt: 10,
  updatedAt: 20,
  ...over,
})
const approval = (over: Partial<Approval>): Approval => ({
  id: `apr_${n++}` as ApprovalId,
  jobId: 'job_x' as JobId,
  key: 'plan',
  kind: 'plan',
  payload: {},
  status: 'pending',
  response: null,
  createdAt: 30,
  respondedAt: null,
  ...over,
})

describe('parseLine', () => {
  it('reads commands with their argument, and plain text as a question', () => {
    const draft = parseLine('/draft  make the intro shorter ')
    expect(draft).toMatchObject({ kind: 'command', arg: 'make the intro shorter' })
    expect(draft.kind === 'command' && draft.command.id).toBe('draft')
    expect(parseLine('Which datasets?')).toEqual({ kind: 'ask', text: 'Which datasets?' })
    expect(parseLine('/nope')).toEqual({ kind: 'unknown-command', name: 'nope' })
    // A slash inside a sentence is text.
    expect(parseLine('and/or methods').kind).toBe('ask')
  })

  it('builds job requests from the project, and refuses to draft without a gap', () => {
    const cmd = (id: string) => COMMANDS.find((c) => c.id === id)
    const plan = cmd('plan')?.action
    expect(plan?.kind === 'job' && plan.build('', base)).toEqual({
      module: 'literature',
      type: 'literature.plan',
      input: { topic: 'sparse attention', venue: 'ACL', yearFrom: 2021, yearTo: 2025 },
    })
    const draft = cmd('draft')?.action
    expect(draft?.kind === 'job' && draft.build('', base)).toMatch(/Choose a gap/)
    expect(
      draft?.kind === 'job' && draft.build('shorter', { ...base, chosenGapId: 'gap_1' }),
    ).toEqual({
      module: 'writing',
      type: 'writing.draft',
      input: { gapId: 'gap_1', request: 'shorter' },
    })
    const extract = cmd('extract')?.action
    expect(extract?.kind === 'job' && extract.build('', base)).toEqual({
      module: 'literature',
      type: 'literature.extract',
      input: {},
    })
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
  })
})

describe('nameFromTopic', () => {
  it('takes the first words, capitalised', () => {
    expect(nameFromTopic('sparse attention, for long documents in legal NLP today')).toBe(
      'Sparse attention for long documents in',
    )
    expect(nameFromTopic('  ')).toBe('My research')
  })
})

describe('buildThread', () => {
  it('merges messages, top-level jobs and approvals in time order', () => {
    const parent = job({ createdAt: 5 })
    const child = job({ parentJobId: parent.id, createdAt: 6 })
    const quiet = job({ type: 'literature.chat', createdAt: 7 })
    const failedChat = job({ type: 'literature.chat', status: 'failed', createdAt: 8 })
    const answered = approval({ status: 'approved', createdAt: 9, respondedAt: 12 })
    const waiting = approval({ createdAt: 11 })
    const items = buildThread({
      messages: [{ id: 'm1', role: 'researcher', text: 'q', passageIds: [], createdAt: 1 }],
      notes: [{ id: 'n1', at: 10, role: 'assistant', text: 'hi' }],
      jobs: [parent, child, quiet, failedChat],
      approvals: [answered, waiting],
    })
    expect(items.map((i) => i.kind)).toEqual([
      'message',
      'job',
      'job',
      'note',
      'approval',
      'answered',
    ])
    const first = items[1]
    expect(first?.kind === 'job' && first.children.map((c) => c.id)).toEqual([child.id])
  })
})

describe('approvalTitle', () => {
  const cell = { paperId: 'pap_1', column: 'method', value: 'GNN', passageId: 'pas_1' }
  it('calls a screening approval with only evidence cells the evidence table', () => {
    const evidence = approval({
      kind: 'screened_papers',
      payload: { decisions: [], evidence: [cell] },
    })
    expect(approvalTitle(evidence)).toBe('the evidence table')
    expect(answeredText({ ...evidence, status: 'approved' })).toBe(
      'You approved the evidence table',
    )
    const screening = approval({
      kind: 'screened_papers',
      payload: { decisions: [{ paperId: 'pap_1', decision: 'include' }], evidence: [cell] },
    })
    expect(approvalTitle(screening)).toBe('the screening')
    expect(approvalTitle(approval({ kind: 'screened_papers', payload: null }))).toBe(
      'the screening',
    )
    expect(
      approvalTitle(
        approval({ kind: 'screened_papers', payload: { decisions: [], evidence: [] } }),
      ),
    ).toBe('the screening')
    expect(approvalTitle(approval({ kind: 'plan' }))).toBe('the search plan')
    expect(nextStep(base, [], [evidence])?.detail).toMatch(/^Answer the evidence table above/)
  })
})

describe('nextStep', () => {
  it('walks the research from plan to export', () => {
    const title = (s: Partial<ProjectState>, jobs: Job[] = []) =>
      nextStep({ ...base, ...s }, jobs, [])?.title
    expect(title({})).toBe('Plan the literature search')
    expect(title({ papers: 12 })).toBe('Screen the 12 papers')
    expect(title({ papers: 12, screened: 12, included: 5 })).toBe('Extract the evidence')
    expect(
      nextStep({ ...base, papers: 12, screened: 12, included: 5 }, [], [])?.action?.run,
    ).toEqual({ command: 'extract' })
    expect(title({ papers: 12, screened: 12, included: 5, evidence: 5 })).toBe('Find research gaps')
    expect(title({ papers: 1, screened: 1, included: 1, evidence: 1, gaps: 3 })).toBe(
      'Choose the gap to work on',
    )
    const drafted = { papers: 1, screened: 1, included: 1, evidence: 1, gaps: 3, chosenGapId: 'g' }
    expect(title(drafted)).toBe('Draft the paper')
    expect(title({ ...drafted, sections: 4 })).toBe('Get a mock review')
    expect(title({ ...drafted, sections: 4, reviews: 3 })).toBe('Run the final checks')
    expect(title({ ...drafted, sections: 4, reviews: 3, checks: { ok: true, stale: true } })).toBe(
      'Run the final checks',
    )
    expect(
      title({ ...drafted, sections: 4, reviews: 3, checks: { ok: false, stale: false } }),
    ).toBe('Fix what the checks found')
    expect(title({ ...drafted, sections: 4, reviews: 3, checks: { ok: true, stale: false } })).toBe(
      'Export the paper',
    )
  })

  it('puts a waiting question and running agents first, and says nothing while unknown', () => {
    expect(nextStep(base, [], [approval({})])?.title).toBe('An agent is waiting for you')
    expect(nextStep(base, [job({ status: 'running' })], [])?.title).toBe('The agents are working')
    // A helper job, such as the extraction an approved screening starts, counts as working.
    const screened = { ...base, papers: 12, screened: 12, included: 5 }
    const parent = job({ type: 'literature.screen' })
    const helper = job({ type: 'literature.extract', status: 'running', parentJobId: parent.id })
    expect(nextStep(screened, [parent, helper], [])?.title).toBe('The agents are working')
    expect(nextStep(base, [job({})], [])?.title).toBe('No papers yet')
    const unknown = { ...base, papers: null, screened: null, included: null, evidence: null }
    expect(nextStep({ ...unknown, gaps: null, sections: null, reviews: null }, [], [])).toBeNull()
  })
})

/** A fake main process for the screen. */
function fakeMain(replies: Record<string, (arg: unknown) => unknown> = {}) {
  const calls: [string, unknown][] = []
  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    calls.push([channel, arg])
    const reply = replies[channel]
    if (reply) return reply(arg)
    if (channel === 'project:recent') return []
    if (channel === 'feature:call') throw new Error('no such module')
    return undefined
  })
  window.libre = { invoke, on: () => () => {} } as unknown as LibreApi
  return calls
}

const showAssistant = (workspace: Workspace, model = true) =>
  render(
    <MemoryRouter>
      <Assistant
        workspace={workspace}
        setup={{ model, project: workspace.project !== null }}
        onChanged={vi.fn(async () => {})}
        open={vi.fn()}
      />
    </MemoryRouter>,
  )

afterEach(cleanup)

describe('Assistant screen', () => {
  it('without a project, a topic starts a project in a picked folder with its plan', async () => {
    const calls = fakeMain({
      'project:pickDir': () => '/home/me/sparse',
      'project:create': () => project,
      'jobs:enqueue': () => ({}),
    })
    showAssistant(emptyWorkspace)
    expect(screen.getByRole('heading', { name: 'What do you want to research?' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'sparse attention for long documents' },
    })
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter' })
    expect(screen.getByLabelText('Project name')).toHaveProperty(
      'value',
      'Sparse attention for long documents',
    )
    fireEvent.click(screen.getByRole('button', { name: /Choose a folder and start/ }))
    await waitFor(() => expect(calls.map(([c]) => c)).toContain('jobs:enqueue'))
    expect(calls.find(([c]) => c === 'project:create')?.[1]).toMatchObject({
      dir: '/home/me/sparse',
      name: 'Sparse attention for long documents',
      topic: 'sparse attention for long documents',
    })
    expect(calls.find(([c]) => c === 'jobs:enqueue')?.[1]).toMatchObject({
      type: 'literature.plan',
    })
  })

  it('asks for a model first when none is connected', () => {
    fakeMain()
    showAssistant(emptyWorkspace, false)
    expect(screen.getByRole('listitem', { name: 'Connect a model' })).toBeTruthy()
  })

  it('in a project, shows agents and approvals, and approves the plan in place', async () => {
    const calls = fakeMain({ 'approvals:respond': () => undefined })
    const plan = approval({
      payload: {
        brief: { summary: 'A brief.', inclusionCriteria: ['peer reviewed'], exclusionCriteria: [] },
        subQuestions: [{ id: 'q1', text: 'Which methods exist?' }],
        queries: [{ subQuestionId: 'q1', text: 'sparse attention', synonyms: [] }],
      },
    })
    showAssistant({
      ...emptyWorkspace,
      project,
      jobs: [job({ status: 'waiting_approval' })],
      approvals: [plan],
    })
    expect(screen.getByText('Planning the literature search')).toBeTruthy()
    expect(screen.getByText('Which methods exist?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Approve and search' }))
    await waitFor(() =>
      expect(calls.find(([c]) => c === 'approvals:respond')?.[1]).toEqual({
        id: plan.id,
        decision: 'approved',
      }),
    )
  })

  it('runs a slash command as a job', async () => {
    const calls = fakeMain({ 'jobs:enqueue': () => ({}) })
    showAssistant({ ...emptyWorkspace, project })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: '/review' } })
    // The first Enter picks the command from the menu, the second sends it.
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Escape' })
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter' })
    await waitFor(() =>
      expect(calls.find(([c]) => c === 'jobs:enqueue')?.[1]).toEqual({
        module: 'writing',
        type: 'writing.review',
        input: {},
      }),
    )
  })

  it('offers evidence extraction while no included paper has a confirmed cell', async () => {
    const calls = fakeMain({
      'jobs:enqueue': () => ({}),
      'feature:call': (arg) => {
        const { name } = arg as { name: string }
        const paper = { id: 'pap_1', title: 'A', year: 2024, authors: [] }
        if (name === 'papers.list') {
          return { papers: [{ paper, included: true, agent: { decision: 'include' } }] }
        }
        // A suggested cell is not evidence yet: gaps read only confirmed cells.
        if (name === 'evidence.list') {
          return { papers: [{ paperId: 'pap_1', cells: [{ confirmed: false }] }] }
        }
        throw new Error('no such module')
      },
    })
    showAssistant({ ...emptyWorkspace, project })

    expect(await screen.findByText('Extract the evidence')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Extract evidence' }))
    await waitFor(() =>
      expect(calls.find(([c]) => c === 'jobs:enqueue')?.[1]).toEqual({
        module: 'literature',
        type: 'literature.extract',
        input: {},
      }),
    )
  })

  it('shows an evidence approval with its own words and a link to the evidence table', async () => {
    const calls = fakeMain({ 'approvals:respond': () => undefined })
    const open = vi.fn()
    const cell = (paperId: string, column: string) => ({
      paperId,
      column,
      value: 'x',
      passageId: 'pas_1',
      confirmed: false,
    })
    const evidence = approval({
      key: 'evidence',
      kind: 'screened_papers',
      payload: {
        decisions: [],
        evidence: [cell('pap_1', 'method'), cell('pap_1', 'result'), cell('pap_2', 'method')],
      },
    })
    render(
      <MemoryRouter>
        <Assistant
          workspace={{
            ...emptyWorkspace,
            project,
            jobs: [job({ type: 'literature.extract', status: 'waiting_approval' })],
            approvals: [evidence],
          }}
          setup={{ model: true, project: true }}
          onChanged={vi.fn(async () => {})}
          open={open}
        />
      </MemoryRouter>,
    )

    expect(
      screen.getByRole('listitem', { name: 'Waiting for you: the evidence table' }),
    ).toBeTruthy()
    expect(screen.getByText(/took 3 cells from 2 papers, each citing a passage/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Review the evidence table' }))
    expect(open).toHaveBeenCalledWith('/literature/evidence')
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(calls.find(([c]) => c === 'approvals:respond')?.[1]).toEqual({
        id: evidence.id,
        decision: 'approved',
      }),
    )
  })
})
