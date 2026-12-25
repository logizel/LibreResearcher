import type { Approval, Job, ModuleId } from '@libre/contracts'
import type { ProgressEvent, PromptCommand, TaskState } from '@libre/ui'
import { draftOf } from '../store'

// The research assistant's rules, kept apart from the screen so they can be tested: what a typed
// line means, what the thread shows, and what the researcher should do next.

/** A request to start a job, as `jobs:enqueue` takes it. */
export interface JobRequest {
  module: ModuleId
  type: string
  input: unknown
}

/** What a slash command does: start a job, or open a screen. */
type CommandAction =
  | { kind: 'job'; build: (arg: string, s: ProjectState) => JobRequest | string }
  | { kind: 'open'; path: string }

export interface AssistantCommand extends PromptCommand {
  action: CommandAction
}

/** What the assistant knows about the open project, from the areas' queries. Null: not known. */
export interface ProjectState {
  topic: string
  venue: string
  yearFrom: number
  yearTo: number
  papers: number | null
  /** Papers the screening agent or the researcher decided on. */
  screened: number | null
  included: number | null
  /** Included papers whose PDF was not read yet (no try so far). Null: not known. */
  includedUnread?: number | null
  /** Papers with confirmed evidence cells. */
  evidence: number | null
  gaps: number | null
  chosenGapId: string | null
  sections: number | null
  reviews: number | null
  checks: { ok: boolean; stale: boolean } | null
}

const needGap = (s: ProjectState) =>
  s.chosenGapId ? null : 'Choose a gap first: type /ideas, or ask for /gaps.'

export const COMMANDS: AssistantCommand[] = [
  {
    id: 'plan',
    label: 'Plan the search',
    description: 'Research brief and search queries',
    argHint: '[topic]',
    action: {
      kind: 'job',
      build: (arg, s) => ({
        module: 'literature',
        type: 'literature.plan',
        input: { topic: arg || s.topic, venue: s.venue, yearFrom: s.yearFrom, yearTo: s.yearTo },
      }),
    },
  },
  {
    id: 'read',
    label: 'Read PDFs',
    description: 'Download the free PDFs, included papers first, and split them into passages',
    action: {
      kind: 'job',
      build: (_arg, s) => ({
        module: 'literature',
        type: 'literature.process',
        input: { limit: Math.min(100, Math.max(10, s.includedUnread ?? 0)) },
      }),
    },
  },
  {
    id: 'screen',
    label: 'Screen papers',
    description: 'Include or exclude the found papers',
    action: {
      kind: 'job',
      build: () => ({ module: 'literature', type: 'literature.screen', input: {} }),
    },
  },
  {
    id: 'extract',
    label: 'Extract evidence',
    description: 'Method, dataset, metric and result for each included paper',
    action: {
      kind: 'job',
      build: () => ({ module: 'literature', type: 'literature.evidence', input: {} }),
    },
  },
  {
    id: 'gaps',
    label: 'Find gaps',
    description: 'Open problems in the evidence, then a debate',
    argHint: '[what to look for]',
    action: {
      kind: 'job',
      build: (arg) => ({
        module: 'ideas',
        type: 'ideas.findGaps',
        input: arg ? { request: arg } : {},
      }),
    },
  },
  {
    id: 'draft',
    label: 'Draft the paper',
    description: 'Write sections for the chosen gap',
    argHint: '[what to change]',
    action: {
      kind: 'job',
      build: (arg, s) =>
        needGap(s) ?? {
          module: 'writing',
          type: 'writing.draft',
          input: { gapId: s.chosenGapId, ...(arg ? { request: arg } : {}) },
        },
    },
  },
  {
    id: 'experiment',
    label: 'Run an experiment',
    description: 'Set up and run code for the chosen gap',
    argHint: '[what to test]',
    action: {
      kind: 'job',
      build: (arg, s) =>
        needGap(s) ?? {
          module: 'experiments',
          type: 'experiments.experiment',
          input: { gapId: s.chosenGapId, ...(arg ? { request: arg } : {}) },
        },
    },
  },
  {
    id: 'prove',
    label: 'Prove a theorem',
    description: 'Write a sentence in Lean, look for a proof, and have Lean check it',
    argHint: '[what to prove]',
    action: {
      kind: 'job',
      build: (arg) =>
        arg
          ? { module: 'experiments', type: 'experiments.prove', input: { claim: arg } }
          : 'Say what to prove, such as: /prove for all real a and b, 2ab is at most a² + b².',
    },
  },
  {
    id: 'review',
    label: 'Mock review',
    description: 'Reviewers and an area chair read the draft',
    action: {
      kind: 'job',
      build: () => ({ module: 'writing', type: 'writing.review', input: {} }),
    },
  },
  {
    id: 'check',
    label: 'Final checks',
    description: 'Claims, DOIs, overlap and venue rules',
    action: {
      kind: 'job',
      build: () => ({ module: 'writing', type: 'writing.finalChecks', input: {} }),
    },
  },
  {
    id: 'zotero-import',
    label: 'Import from Zotero',
    description: 'Add your Zotero library to the project',
    action: {
      kind: 'job',
      build: () => ({
        module: 'writing',
        type: 'writing.zotero',
        input: { direction: 'pull', which: 'included' },
      }),
    },
  },
  {
    id: 'zotero-push',
    label: 'Send to Zotero',
    description: 'Put the cited papers in your Zotero library',
    action: {
      kind: 'job',
      build: () => ({
        module: 'writing',
        type: 'writing.zotero',
        input: { direction: 'push', which: 'cited' },
      }),
    },
  },
  {
    id: 'papers',
    label: 'Papers',
    description: 'Open the found papers',
    action: { kind: 'open', path: '/literature/papers' },
  },
  {
    id: 'screening',
    label: 'Screening',
    description: 'Open the screening table',
    action: { kind: 'open', path: '/literature/screening' },
  },
  {
    id: 'evidence',
    label: 'Evidence',
    description: 'Open the evidence table',
    action: { kind: 'open', path: '/literature/evidence' },
  },
  {
    id: 'ideas',
    label: 'Ideas',
    description: 'Open gaps and debates',
    action: { kind: 'open', path: '/ideas' },
  },
  {
    id: 'editor',
    label: 'Editor',
    description: 'Open the paper editor',
    action: { kind: 'open', path: '/writing' },
  },
  {
    id: 'reviews',
    label: 'Reviews',
    description: 'Open the mock reviews',
    action: { kind: 'open', path: '/writing/reviews' },
  },
  {
    id: 'export',
    label: 'Export',
    description: 'Sign off and export the paper',
    action: { kind: 'open', path: '/writing/submission' },
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Providers, keys and models',
    action: { kind: 'open', path: '/settings' },
  },
]

/** What a typed line means. */
export type Parsed =
  | { kind: 'command'; command: AssistantCommand; arg: string }
  | { kind: 'unknown-command'; name: string }
  | { kind: 'ask'; text: string }

export function parseLine(line: string): Parsed {
  const text = line.trim()
  const m = text.match(/^\/([\w-]+)\s*([\s\S]*)$/)
  if (!m) return { kind: 'ask', text }
  const name = (m[1] ?? '').toLowerCase()
  const command = COMMANDS.find((c) => c.id === name)
  return command
    ? { kind: 'command', command, arg: (m[2] ?? '').trim() }
    : { kind: 'unknown-command', name }
}

/** A suggested name for a project, from its topic: the first few words. */
export function nameFromTopic(topic: string): string {
  const words = topic
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const name = words.slice(0, 6).join(' ')
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'My research'
}

export function taskState(status: Job['status']): TaskState {
  switch (status) {
    case 'queued':
      return 'queued'
    case 'running':
      return 'running'
    case 'waiting_approval':
      return 'waiting'
    case 'succeeded':
      return 'done'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
  }
}

/** What each job does, in words, for its row in the thread. */
const JOB_TITLES: Record<string, string> = {
  'literature.chat': 'Answering your question',
  'literature.plan': 'Planning the literature search',
  'literature.research': 'Searching scholarly sources',
  'literature.screen': 'Screening the papers',
  'literature.evidence': 'Extracting evidence',
  'literature.followCitations': 'Following the citations of included papers',
  'literature.process': 'Reading the PDFs',
  'literature.importPapers': 'Importing papers',
  'ideas.findGaps': 'Looking for research gaps',
  'ideas.debate': 'Debating the ideas',
  'experiments.start': 'Setting up an experiment',
  'experiments.experiment': 'Running an experiment',
  'experiments.prove': 'Proving a theorem',
  'experiments.installDocker': 'Installing Docker',
  'writing.draft': 'Drafting the paper',
  'writing.verifyClaim': 'Checking a claim',
  'writing.review': 'Mock reviewing the draft',
  'writing.finalChecks': 'Running the final checks',
  'writing.export': 'Exporting the paper',
  'writing.zotero': 'Syncing with Zotero',
}

export function jobLabel(type: string): string {
  if (JOB_TITLES[type]) return JOB_TITLES[type]
  const rest = type.split('.').slice(1).join(' ') || type
  return (
    rest.charAt(0).toUpperCase() +
    rest
      .slice(1)
      .replace(/([A-Z])/g, ' $1')
      .toLowerCase()
  )
}

/** A local line from the assistant itself, not stored in the project. */
export interface LocalNote {
  id: string
  at: number
  role: 'researcher' | 'assistant'
  text: string
}

export interface ChatMessage {
  id: string
  role: 'researcher' | 'assistant'
  text: string
  passageIds: string[]
  createdAt: number
}

/** The job id of a stored library answer (its id is `<job id>:a`). */
const answerJob = (m: ChatMessage) => m.id.replace(/:a$/, '')

/** True when this answer streamed onto the screen while it was written, so it needs no reveal. */
export function streamedLive(m: ChatMessage, progress: Record<string, ProgressEvent[]>): boolean {
  return (progress[answerJob(m)] ?? []).some((e) => draftOf(e) !== null)
}

/**
 * The library answer being written now: its job, its steps so far and the text the model has
 * written (null before the first words). A finished job whose answer is not loaded yet still
 * counts, so its text stays on the screen until the stored answer replaces it.
 */
export function liveAnswer(
  jobs: Job[],
  progress: Record<string, ProgressEvent[]>,
  stored: ChatMessage[],
): { job: Job; steps: string[]; draft: string | null } | null {
  const chats = jobs.filter((j) => j.type === 'literature.chat')
  const answered = new Set(stored.filter((m) => m.role === 'assistant').map(answerJob))
  const draft = (j: Job) => draftOf(progress[j.id]?.at(-1))
  const job = chats.find(
    (j) =>
      !answered.has(j.id) &&
      (j.status === 'queued' ||
        j.status === 'running' ||
        (j.status === 'succeeded' && draft(j) !== null)),
  )
  if (!job) return null
  const events = progress[job.id] ?? []
  return { job, steps: events.map((e) => e.message), draft: draft(job) }
}

export type ThreadItem =
  | { kind: 'message'; at: number; message: ChatMessage }
  | { kind: 'note'; at: number; note: LocalNote }
  | { kind: 'job'; at: number; job: Job; children: Job[] }
  | { kind: 'approval'; at: number; approval: Approval }
  | { kind: 'answered'; at: number; approval: Approval }

/** Jobs that show as messages, not as task rows. */
const QUIET = new Set(['literature.chat'])

/** Everything in one list, oldest first: messages, agents' work and their questions. */
export function buildThread(input: {
  messages: ChatMessage[]
  notes: LocalNote[]
  jobs: Job[]
  approvals: Approval[]
}): ThreadItem[] {
  const children = new Map<string, Job[]>()
  for (const j of input.jobs) {
    if (!j.parentJobId) continue
    children.set(j.parentJobId, [...(children.get(j.parentJobId) ?? []), j])
  }
  const items: ThreadItem[] = [
    ...input.messages.map((message) => ({
      kind: 'message' as const,
      at: message.createdAt,
      message,
    })),
    ...input.notes.map((note) => ({ kind: 'note' as const, at: note.at, note })),
    ...input.jobs
      .filter((j) => !j.parentJobId && !(QUIET.has(j.type) && j.status !== 'failed'))
      .map((job) => ({
        kind: 'job' as const,
        at: job.createdAt,
        job,
        children: children.get(job.id) ?? [],
      })),
    ...input.approvals.flatMap((approval): ThreadItem[] =>
      approval.status === 'pending'
        ? [{ kind: 'approval', at: approval.createdAt, approval }]
        : [
            { kind: 'approval', at: approval.createdAt, approval },
            { kind: 'answered', at: approval.respondedAt ?? approval.createdAt, approval },
          ],
    ),
  ]
  // An answered approval keeps its card only as a note.
  return items
    .filter((i) => !(i.kind === 'approval' && i.approval.status !== 'pending'))
    .sort((a, b) => a.at - b.at)
}

export const APPROVAL_TITLES: Record<Approval['kind'], string> = {
  plan: 'the search plan',
  screened_papers: 'the screening',
  chosen_gap: 'the gap to work on',
  experiment_setup: 'the experiment setup',
  theorem: 'the theorem to prove',
  submission: 'the submission',
  generic: 'the reviewers’ points',
}

export function answeredText(a: Approval): string {
  const what = APPROVAL_TITLES[a.kind]
  if (a.status === 'approved') return `You approved ${what}`
  if (a.status === 'edited') return `You changed and approved ${what}`
  return `You rejected ${what}`
}

/** The one thing to do now, with the button that does it. */
export interface NextStep {
  title: string
  detail: string
  action?: { label: string; run: { command: string; arg?: string } | { open: string } }
}

const LIVE: Job['status'][] = ['queued', 'running', 'waiting_approval']

/** The literature screening job screens this many papers per run (`SCREEN_PER_RUN`). */
const SCREEN_PER_RUN = 100

export function nextStep(s: ProjectState, jobs: Job[], pending: Approval[]): NextStep | null {
  if (pending.length > 0) {
    return {
      title: 'An agent is waiting for you',
      detail: `Answer ${APPROVAL_TITLES[pending[0]?.kind ?? 'generic']} above. The agent continues as soon as you do.`,
    }
  }
  // Helper jobs count too: the searches the plan starts are its children, and while they run the
  // project has no papers yet, which is not "the search found nothing".
  const running = jobs.filter((j) => LIVE.includes(j.status))
  if (running.length > 0) {
    return {
      title: 'The agents are working',
      detail: 'Follow their steps above. Ask the library a question in the meantime, if you like.',
    }
  }
  const ran = (type: string) => jobs.some((j) => j.type === type && j.status === 'succeeded')
  if (s.papers === 0 && !ran('literature.plan')) {
    return {
      title: 'Plan the literature search',
      detail: `The planner writes a research brief and search queries for “${s.topic}”, and asks you to approve them.`,
      action: { label: 'Plan the search', run: { command: 'plan' } },
    }
  }
  if (s.papers === 0) {
    return {
      title: 'No papers yet',
      detail:
        'The search found nothing to keep. Plan again with a wider topic, such as /plan with other words.',
      action: { label: 'Plan again', run: { command: 'plan' } },
    }
  }
  if (s.papers !== null && s.papers > 0 && s.screened === 0) {
    return {
      title:
        s.papers > SCREEN_PER_RUN
          ? `Screen the ${SCREEN_PER_RUN} most relevant of ${s.papers} papers`
          : `Screen the ${s.papers} papers`,
      detail:
        'The screening agent proposes include or exclude for each paper, with a reason. You approve the list.',
      action: { label: 'Screen papers', run: { command: 'screen' } },
    }
  }
  if (s.included && s.evidence === 0 && s.includedUnread && !ran('literature.process')) {
    return {
      title: `Read the PDFs of the ${s.includedUnread} included papers`,
      detail:
        'The app downloads the free, legal PDFs and splits them into passages that claims can cite. A paper without a free PDF keeps its abstract.',
      action: { label: 'Read PDFs', run: { command: 'read' } },
    }
  }
  if (s.included !== null && s.included > 0 && s.evidence === 0) {
    return {
      title: 'Extract and confirm the evidence table',
      detail:
        'The evidence agent takes the method, dataset, metric and result from each included paper (its PDF, or its abstract). Confirm the cells you agree with: gaps are found only in confirmed cells.',
      action: { label: 'Extract evidence', run: { command: 'extract' } },
    }
  }
  if (s.evidence !== null && s.evidence > 0 && s.gaps === 0) {
    return {
      title: 'Find research gaps',
      detail:
        'The gap finder reads the confirmed evidence and proposes open problems, then debates the best ones.',
      action: { label: 'Find gaps', run: { command: 'gaps' } },
    }
  }
  if (s.gaps !== null && s.gaps > 0 && !s.chosenGapId) {
    return {
      title: 'Choose the gap to work on',
      detail: `There are ${s.gaps} gaps. Pick one, with its arguments for and against.`,
      action: { label: 'Open Ideas', run: { open: '/ideas' } },
    }
  }
  if (s.chosenGapId && s.sections === 0) {
    return {
      title: 'Draft the paper',
      detail:
        'The drafting agent writes each section from your evidence, and every claim is checked against its source.',
      action: { label: 'Draft the paper', run: { command: 'draft' } },
    }
  }
  if (s.sections !== null && s.sections > 0 && s.reviews === 0) {
    return {
      title: 'Get a mock review',
      detail: 'Reviewers in the style of your venue read the draft, and an area chair sums up.',
      action: { label: 'Mock review', run: { command: 'review' } },
    }
  }
  if (s.sections !== null && s.sections > 0 && (s.checks === null || s.checks.stale)) {
    return {
      title: 'Run the final checks',
      detail: 'Claims, references and DOIs, text overlap and the venue’s rules, before you export.',
      action: { label: 'Run final checks', run: { command: 'check' } },
    }
  }
  if (s.checks && !s.checks.ok) {
    return {
      title: 'Fix what the checks found',
      detail: 'Open Submission to see each failed check, then run the checks again.',
      action: { label: 'Open Submission', run: { open: '/writing/submission' } },
    }
  }
  if (s.checks?.ok) {
    return {
      title: 'Export the paper',
      detail: 'Every check passed. Sign off, then export Word, LaTeX or PDF.',
      action: { label: 'Open Submission', run: { open: '/writing/submission' } },
    }
  }
  return null
}

export interface FlowStepInfo {
  id: string
  label: string
  state: 'done' | 'running' | 'now' | 'next' | 'skipped'
  detail?: string
  optional?: boolean
  /** The screen to open on a click. */
  open: string
}

/**
 * The thirteen steps of the PDF's flow, folded into eleven the researcher acts on, each done,
 * running, the one to do now, later, or skipped (an experiment, when drafting went ahead without).
 */
export function researchFlow(s: ProjectState, jobs: Job[]): FlowStepInfo[] {
  const ran = (type: string) => jobs.some((j) => j.type === type && j.status === 'succeeded')
  const live = (...types: string[]) =>
    jobs.some((j) => types.includes(j.type) && LIVE.includes(j.status))
  const n = (v: number | null) => v ?? 0
  const plural = (v: number, one: string) => `${v} ${one}${v === 1 ? '' : 's'}`
  const raw: (Omit<FlowStepInfo, 'state'> & { done: boolean; running: boolean })[] = [
    {
      id: 'plan',
      label: 'Plan',
      open: '/literature',
      done: ran('literature.plan') || n(s.papers) > 0,
      running: live('literature.plan'),
    },
    {
      id: 'search',
      label: 'Search',
      open: '/literature/papers',
      done: n(s.papers) > 0,
      running: live('literature.research'),
      detail: s.papers ? plural(s.papers, 'paper') : undefined,
    },
    {
      id: 'process',
      label: 'Read PDFs',
      open: '/literature/papers',
      done: ran('literature.process') || n(s.evidence) > 0,
      running: live('literature.process'),
    },
    {
      id: 'screen',
      label: 'Screen',
      open: '/literature/screening',
      done: n(s.screened) > 0,
      running: live('literature.screen'),
      detail: s.included ? `${s.included} included` : undefined,
    },
    {
      id: 'evidence',
      label: 'Evidence',
      open: '/literature/evidence',
      done: n(s.evidence) > 0,
      running: live('literature.evidence'),
      detail: s.evidence ? plural(s.evidence, 'paper') : undefined,
    },
    {
      id: 'gap',
      label: 'Choose a gap',
      open: '/ideas',
      done: s.chosenGapId !== null,
      running: live('ideas.findGaps', 'ideas.debate'),
      detail: s.gaps && !s.chosenGapId ? plural(s.gaps, 'gap') : undefined,
    },
    {
      id: 'experiment',
      label: 'Experiment',
      open: '/experiments',
      optional: true,
      done: ran('experiments.experiment'),
      running: live('experiments.experiment'),
    },
    {
      id: 'draft',
      label: 'Draft',
      open: '/writing',
      done: n(s.sections) > 0,
      running: live('writing.draft'),
      detail: s.sections ? plural(s.sections, 'section') : undefined,
    },
    {
      id: 'review',
      label: 'Review',
      open: '/writing/reviews',
      done: n(s.reviews) > 0,
      running: live('writing.review'),
    },
    {
      id: 'checks',
      label: 'Final checks',
      open: '/writing/submission',
      done: s.checks?.ok === true && !s.checks.stale,
      running: live('writing.finalChecks'),
      detail: s.checks && !s.checks.ok ? 'failed' : s.checks?.stale ? 'out of date' : undefined,
    },
    {
      id: 'export',
      label: 'Export',
      open: '/writing/submission',
      done: ran('writing.export'),
      running: live('writing.export'),
    },
  ]
  const nowIndex = raw.findIndex((r) => !r.done && !r.optional)
  return raw.map(({ done, running, ...step }, i) => {
    const laterDone = raw.slice(i + 1).some((r) => r.done)
    const state: FlowStepInfo['state'] = running
      ? 'running'
      : done
        ? 'done'
        : step.optional
          ? laterDone
            ? 'skipped'
            : 'next'
          : i === nowIndex
            ? 'now'
            : 'next'
    return { ...step, state }
  })
}
