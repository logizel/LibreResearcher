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
import { approvalView } from '../src/renderer/approvalViews'
import { Assistant } from '../src/renderer/assistant/Assistant'
import {
  buildThread,
  COMMANDS,
  liveAnswer,
  nameFromTopic,
  nextStep,
  type ProjectState,
  parseLine,
  researchFlow,
  streamedLive,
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
    const prove = cmd('prove')?.action
    expect(prove?.kind === 'job' && prove.build('', base)).toMatch(/Say what to prove/)
    expect(prove?.kind === 'job' && prove.build('n + 0 is n', base)).toEqual({
      module: 'experiments',
      type: 'experiments.prove',
      input: { claim: 'n + 0 is n' },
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

describe('nextStep', () => {
  it('walks the research from plan to export', () => {
    const title = (s: Partial<ProjectState>, jobs: Job[] = []) =>
      nextStep({ ...base, ...s }, jobs, [])?.title
    expect(title({})).toBe('Plan the literature search')
    expect(title({ papers: 12 })).toBe('Screen the 12 papers')
    expect(title({ papers: 715 })).toBe('Screen the 100 most relevant of 715 papers')
    expect(title({ papers: 12, screened: 12, included: 5, includedUnread: 5 })).toBe(
      'Read the PDFs of the 5 included papers',
    )
    expect(title({ papers: 12, screened: 12, included: 5 })).toBe(
      'Extract and confirm the evidence table',
    )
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
    expect(nextStep(base, [job({})], [])?.title).toBe('No papers yet')
    // The searches the plan starts are its children: while they run, there is no "nothing found".
    const searching = [job({}), job({ status: 'running', parentJobId: job({}).id })]
    expect(nextStep(base, searching, [])?.title).toBe('The agents are working')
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
})

describe('researchFlow', () => {
  const states = (s: Partial<ProjectState>, jobs: Job[] = []) =>
    Object.fromEntries(researchFlow({ ...base, ...s }, jobs).map((x) => [x.id, x.state]))

  it('starts at the plan', () => {
    const flow = states({})
    expect(flow.plan).toBe('now')
    expect(flow.search).toBe('next')
    expect(flow.experiment).toBe('next')
  })

  it('shows a running job and moves on as steps finish', () => {
    expect(states({}, [job({ type: 'literature.plan', status: 'running' })]).plan).toBe('running')
    const flow = states({ papers: 12, screened: 12, included: 5 }, [job({})])
    expect(flow.search).toBe('done')
    expect(flow.screen).toBe('done')
    expect(flow.process).toBe('now')
  })

  it('marks a skipped experiment once drafting went ahead', () => {
    const flow = states(
      { papers: 3, screened: 3, evidence: 2, chosenGapId: 'gap_1', sections: 4 },
      [job({})],
    )
    expect(flow.gap).toBe('done')
    expect(flow.experiment).toBe('skipped')
    expect(flow.draft).toBe('done')
    expect(flow.review).toBe('now')
  })
})

const View = () => null
const Other = () => null

describe('approvalView', () => {
  const modules = [
    { id: 'ideas' as const, nav: [], routes: [], approvals: { chosen_gap: View, generic: View } },
    { id: 'writing' as const, nav: [], routes: [], approvals: { generic: Other } },
  ]

  it('uses the view of the module that owns the job', () => {
    const owner = job({ id: 'job_w' as JobId, module: 'writing', type: 'writing.review' })
    const a = approval({ jobId: owner.id, kind: 'generic' })
    expect(approvalView(a, [owner], modules)).toBe(Other)
    const plan = approval({ jobId: owner.id, kind: 'plan' })
    expect(approvalView(plan, [owner], modules)).toBeNull()
  })

  it('without the job, uses the only view for that kind', () => {
    expect(approvalView(approval({ kind: 'chosen_gap' }), [], modules)).toBe(View)
    expect(approvalView(approval({ kind: 'generic' }), [], modules)).toBeNull()
  })
})

describe('liveAnswer', () => {
  const chat = (over: Partial<Job>) =>
    job({ type: 'literature.chat', status: 'running', input: { question: 'q' }, ...over })
  const writing = (id: string, draft?: string) => ({
    [id]: [
      { jobId: id as JobId, message: 'Searching the library' },
      { jobId: id as JobId, message: 'Writing the answer', ...(draft ? { data: { draft } } : {}) },
    ],
  })

  it('shows the text the model has written so far', () => {
    const j = chat({})
    const live = liveAnswer([j], writing(j.id, 'Sparse attention'), [])
    expect(live?.job.id).toBe(j.id)
    expect(live?.steps).toEqual(['Searching the library', 'Writing the answer'])
    expect(live?.draft).toBe('Sparse attention')
  })

  it('keeps a finished answer on the screen until the stored one arrives, then hides it', () => {
    const j = chat({ status: 'succeeded' })
    const progress = writing(j.id, 'Sparse attention cuts cost.')
    expect(liveAnswer([j], progress, [])?.draft).toBe('Sparse attention cuts cost.')
    const answer = {
      id: `${j.id}:a`,
      role: 'assistant' as const,
      text: 'Sparse attention cuts cost.',
      passageIds: [],
      createdAt: 30,
    }
    expect(liveAnswer([j], progress, [answer])).toBeNull()
    // It streamed onto the screen, so it does not stream in a second time.
    expect(streamedLive(answer, progress)).toBe(true)
    expect(streamedLive(answer, {})).toBe(false)
  })

  it('has nothing to show for a finished job that never streamed, or a failed one', () => {
    expect(liveAnswer([chat({ status: 'succeeded' })], {}, [])).toBeNull()
    const failed = chat({ status: 'failed' })
    expect(liveAnswer([failed], writing(failed.id, 'half'), [])).toBeNull()
  })
})
