import { appRoutes, type Job, type PassageId, type RecentProject } from '@libre/contracts'
import {
  AgentTask,
  AssistantMessage,
  Button,
  ChatNote,
  ChatThread,
  LiveText,
  LoadingState,
  type MessageSource,
  PixelLoader,
  PromptBar,
  type PromptMention,
  ResearchFlow,
  readProgressData,
  SuggestionCard,
  ThinkingTrace,
  UserMessage,
  useFeatureCall,
} from '@libre/ui'
import { FolderOpen, PlugZap, Sparkles } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { ConnectModelForm } from '../screens/ConnectModel'
import { planNotStarted, type SetupStatus } from '../setup'
import { RUN_COMMAND_EVENT } from '../shell/Palette'
import { areaLabel } from '../shell/screens'
import type { Workspace } from '../store'
import { useAction } from '../useAction'
import { useRespond } from '../useRespond'
import { ApprovalBlock } from './ApprovalBlock'
import {
  type AssistantCommand,
  answeredText,
  buildThread,
  type ChatMessage,
  COMMANDS,
  jobLabel,
  type LocalNote,
  liveAnswer,
  nextStep,
  type ProjectState,
  parseLine,
  researchFlow,
  streamedLive,
  taskState,
} from './logic'
import { StartProject } from './StartProject'

/** How many thread items show at first. Older ones open with a button. */
const PAGE = 40

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

let noteCount = 0
const note = (role: LocalNote['role'], text: string): LocalNote => ({
  id: `note-${Date.now()}-${noteCount++}`,
  at: Date.now(),
  role,
  text,
})

export interface AssistantProps {
  workspace: Workspace
  setup: SetupStatus | null
  /** Settings, keys or the open project changed. */
  onChanged: () => Promise<void>
  /** Opens a screen in a tab. */
  open: (path: string) => void
}

/**
 * The research assistant: the first screen. One conversation holds the researcher's questions,
 * the library's answers, every agent's work and every question an agent asks.
 */
export function Assistant(props: AssistantProps) {
  return props.workspace.project ? (
    <ProjectAssistant key={props.workspace.project.id} {...props} />
  ) : (
    <NoProject {...props} />
  )
}

/** The page frame: a scrolling thread and the composer pinned under it. */
function Frame({
  children,
  composer,
  after,
}: {
  children: ReactNode
  composer: ReactNode
  /** Under an inline composer, such as example topics. With it, the composer does not stick. */
  after?: ReactNode
}) {
  if (after !== undefined) {
    return (
      <section
        aria-label="Research assistant"
        className="app-assistant mx-auto flex w-full max-w-3xl flex-col gap-5"
      >
        {children}
        {composer}
        {after}
      </section>
    )
  }
  return (
    // Tall enough that the composer sits at the bottom of the window, even in a short thread.
    <section
      aria-label="Research assistant"
      className="app-assistant mx-auto flex min-h-[calc(100vh-7.5rem)] w-full max-w-3xl flex-col"
    >
      <div className="flex flex-1 flex-col gap-5 pb-6">{children}</div>
      <div className="sticky bottom-0 -mx-2 -mb-6 bg-gradient-to-t from-background via-background to-transparent px-2 pt-6 pb-4">
        {composer}
      </div>
    </section>
  )
}

function ConnectModel({ onDone }: { onDone: () => Promise<void> }) {
  return (
    <li
      aria-label="Connect a model"
      className="flex animate-lr-fade-up flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3.5"
    >
      <div className="flex items-center gap-2 text-sm font-semibold">
        <PlugZap aria-hidden className="size-4 text-primary" />
        First, connect a model
      </div>
      <p className="m-0 text-sm text-muted-foreground">
        The agents need a model to think with. Free providers work: OpenRouter, Groq, Gemini,
        Cerebras and Mistral have free tiers, and Ollama runs on your own computer with no key.
      </p>
      <ConnectModelForm onDone={onDone} />
    </li>
  )
}

const EXAMPLES = [
  'Retrieval-augmented generation for low-resource languages',
  'Sleep and memory consolidation in older adults',
  'Graph neural networks for drug–target interaction',
]

function NoProject({ setup, onChanged }: AssistantProps) {
  const [draft, setDraft] = useState('')
  const [topic, setTopic] = useState<string | null>(null)
  const [notes, setNotes] = useState<LocalNote[]>([])
  const [recent, setRecent] = useState<RecentProject[]>([])
  const { error, run } = useAction()

  useEffect(() => {
    void window.libre
      .invoke('project:recent')
      .then(setRecent)
      .catch(() => setRecent([]))
  }, [])

  const send = () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    if (text.startsWith('/')) {
      setNotes((n) => [
        ...n,
        note('researcher', text),
        note(
          'assistant',
          'Commands work once a project is open. First, tell me your research topic.',
        ),
      ])
      return
    }
    setNotes((n) => [...n, note('researcher', text)])
    setTopic(text)
  }

  const openRecent = (dir: string) =>
    run(async () => {
      await window.libre.invoke('project:open', { dir })
      await onChanged()
    })

  const openFolder = () =>
    run(async () => {
      const dir = await window.libre.invoke('project:pickDir')
      if (dir === null) return
      await window.libre.invoke('project:open', { dir })
      await onChanged()
    })

  const needsModel = setup !== null && !setup.model

  return (
    <Frame
      composer={
        <PromptBar
          value={draft}
          onChange={setDraft}
          onSubmit={send}
          autoFocus
          placeholder="Describe your research topic, such as “sparse attention for long documents”"
          disabled={topic !== null}
          footer={<span>Your topic starts a new project</span>}
        />
      }
      after={
        (topic === null && notes.length === 0 && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setDraft(e)}
                  className="rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {e}
                </button>
              ))}
            </div>
            <div className="flex flex-col items-center gap-2 text-sm">
              {recent.length > 0 && (
                <>
                  <span className="text-xs text-muted-foreground">Or continue a project</span>
                  <ul
                    aria-label="Recent projects"
                    className="m-0 flex list-none flex-wrap justify-center gap-2 p-0"
                  >
                    {recent.slice(0, 5).map((p) => (
                      <li key={p.dir}>
                        <Button
                          size="sm"
                          variant="outline"
                          title={p.dir}
                          onClick={() => openRecent(p.dir)}
                        >
                          <FolderOpen />
                          {p.name}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <Button size="sm" variant="ghost-muted" onClick={openFolder}>
                Open a project folder…
              </Button>
            </div>
          </div>
        )) ||
        null
      }
    >
      <header className="flex flex-col items-center gap-2 pt-10 pb-2 text-center">
        <span className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Sparkles aria-hidden className="size-5" />
        </span>
        <h1 className="m-0 text-2xl font-semibold tracking-tight">What do you want to research?</h1>
        <p className="m-0 max-w-lg text-sm text-muted-foreground">
          Tell me your topic. I plan the literature search, read the papers, find gaps, and help you
          draft and check the paper. You approve every important step.
        </p>
      </header>
      <ErrorNote message={error} />

      <ChatThread>
        {needsModel && <ConnectModel onDone={onChanged} />}
        {notes.map((n) =>
          n.role === 'researcher' ? (
            <UserMessage key={n.id} time={time(n.at)}>
              {n.text}
            </UserMessage>
          ) : (
            <AssistantMessage key={n.id}>{n.text}</AssistantMessage>
          ),
        )}
        {topic !== null && (
          <StartProject
            topic={topic}
            onCancel={() => {
              setDraft(topic)
              setTopic(null)
            }}
            onStarted={async ({ plan }) => {
              if (!plan.ok) setNotes((n) => [...n, note('assistant', planNotStarted(plan.error))])
              await onChanged()
            }}
          />
        )}
      </ChatThread>
    </Frame>
  )
}

interface ChatList {
  messages: ChatMessage[]
  sources: Record<string, { paperId: string; title: string; page: number; text: string }>
}
interface PaperRow {
  paper: { id: string; title: string; year: number; authors: string[] }
  included: boolean | null
  pdfStatus?: 'pending' | 'ok' | 'failed' | null
  agent?: unknown
  researcher?: unknown
}

const LIVE: Job['status'][] = ['queued', 'running', 'waiting_approval']

/** A count from a query, or null while it is not known (loading, failed, or no such area). */
const count = <T,>(data: T | undefined, pick: (d: T) => number): number | null =>
  data === undefined ? null : pick(data)

function ProjectAssistant({ workspace, setup, onChanged, open }: AssistantProps) {
  const project = workspace.project
  const { error, run } = useAction()
  const { error: respondError, respond } = useRespond()
  const [draft, setDraft] = useState('')
  const [attached, setAttached] = useState<PromptMention[]>([])
  const [notes, setNotes] = useState<LocalNote[]>([])
  const [shown, setShown] = useState(PAGE)
  const end = useRef<HTMLDivElement>(null)
  // Answers that arrive after this screen opened stream in; older ones show at once.
  const [openedAt] = useState(() => Date.now())

  const chat = useFeatureCall<ChatList>('literature', 'chat.list', undefined, { topics: ['chat'] })
  const papers = useFeatureCall<{ papers: PaperRow[] }>(
    'literature',
    'papers.list',
    {},
    {
      topics: ['papers'],
    },
  )
  const evidence = useFeatureCall<{ papers: { cells: unknown[] }[] }>(
    'literature',
    'evidence.list',
    {},
    { topics: ['evidence'] },
  )
  const ideas = useFeatureCall<{ gaps: unknown[]; chosenGapId: string | null }>(
    'ideas',
    'overview',
    undefined,
    { topics: ['gaps'] },
  )
  const manuscript = useFeatureCall<{ sections: number }>(
    'writing',
    'manuscript.status',
    undefined,
    {
      topics: ['sections', 'claims', 'venue'],
    },
  )
  const reviews = useFeatureCall<{ reviews: unknown[] }>('writing', 'reviews.list', undefined, {
    topics: ['reviews'],
  })
  const checks = useFeatureCall<{ ok: boolean; stale: boolean } | null>(
    'writing',
    'finalChecks.latest',
    undefined,
    { topics: ['finalChecks', 'sections', 'claims'] },
  )

  const state: ProjectState = {
    topic: project?.topic ?? '',
    venue: project?.venue ?? '',
    yearFrom: project?.yearFrom ?? new Date().getFullYear() - 5,
    yearTo: project?.yearTo ?? new Date().getFullYear(),
    papers: count(papers.data, (d) => d.papers.length),
    screened: count(papers.data, (d) => d.papers.filter((p) => p.agent || p.researcher).length),
    included: count(papers.data, (d) => d.papers.filter((p) => p.included === true).length),
    includedUnread: count(
      papers.data,
      (d) =>
        d.papers.filter((p) => p.included === true && (p.pdfStatus ?? 'pending') === 'pending')
          .length,
    ),
    evidence: count(evidence.data, (d) => d.papers.filter((p) => p.cells.length > 0).length),
    gaps: count(ideas.data, (d) => d.gaps.length),
    chosenGapId: ideas.data?.chosenGapId ?? null,
    sections: count(manuscript.data, (d) => d.sections),
    reviews: count(reviews.data, (d) => d.reviews.length),
    checks: checks.data === undefined ? null : (checks.data ?? null),
  }

  const pending = workspace.approvals.filter((a) => a.status === 'pending')
  const stored = chat.data?.messages ?? []
  const storedQuestions = new Set(stored.filter((m) => m.role === 'researcher').map((m) => m.text))
  // A question shows from the moment it is sent; the stored copy replaces it.
  const visibleNotes = notes.filter(
    (n) => !(n.role === 'researcher' && storedQuestions.has(n.text)),
  )
  const thread = buildThread({
    messages: stored,
    notes: visibleNotes,
    jobs: workspace.jobs,
    approvals: workspace.approvals,
  })
  const hidden = Math.max(0, thread.length - shown)
  const live = liveAnswer(workspace.jobs, workspace.progress, stored)
  const thinking = live !== null && live.job.status !== 'succeeded'
  const step = setup?.model === false ? null : nextStep(state, workspace.jobs, pending)

  const mentions = useMemo<PromptMention[]>(
    () =>
      (papers.data?.papers ?? []).map((p) => ({
        id: p.paper.id,
        label: p.paper.title,
        detail: `${p.paper.authors[0]?.split(/[ ,]/)[0] ?? ''} ${p.paper.year}`.trim(),
      })),
    [papers.data],
  )

  // Follow the conversation as it grows, also while an answer is being written.
  const draftLength = live?.draft?.length ?? 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the thread grows
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [thread.length, thinking, draftLength])

  const say = (text: string) => setNotes((n) => [...n, note('assistant', text)])

  const runCommand = (command: AssistantCommand, arg: string) =>
    run(async () => {
      if (command.action.kind === 'open') {
        open(command.action.path)
        return
      }
      const req = command.action.build(arg, state)
      if (typeof req === 'string') {
        say(req)
        return
      }
      await window.libre.invoke('jobs:enqueue', req)
    })

  // A command picked in the Ctrl/Cmd+K search runs here, as if it was typed.
  const latestRun = useRef(runCommand)
  latestRun.current = runCommand
  useEffect(() => {
    const onRun = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      const command = COMMANDS.find((c) => c.id === id)
      if (!command) return
      setNotes((n) => [...n, note('researcher', `/${command.id}`)])
      void latestRun.current(command, '')
    }
    window.addEventListener(RUN_COMMAND_EVENT, onRun)
    return () => window.removeEventListener(RUN_COMMAND_EVENT, onRun)
  }, [])

  const send = () => {
    const text = draft.trim()
    if (!text) return
    const parsed = parseLine(text)
    setDraft('')
    if (parsed.kind === 'command') {
      setNotes((n) => [...n, note('researcher', text)])
      void runCommand(parsed.command, parsed.arg)
      return
    }
    if (parsed.kind === 'unknown-command') {
      setNotes((n) => [...n, note('researcher', text)])
      say(`There is no /${parsed.name} command. Type / to see them all.`)
      return
    }
    if (setup?.model === false) {
      setNotes((n) => [...n, note('researcher', text)])
      say('Connect a model first, in the card above. Then ask again.')
      return
    }
    if (state.papers === 0) {
      setNotes((n) => [...n, note('researcher', text)])
      say(
        'The library has no papers yet, so I cannot answer from it. I only answer from papers in this project, with sources. Run the literature search first: approve the plan, or type /plan.',
      )
      return
    }
    const about =
      attached.length > 0 ? `\n\nAbout: ${attached.map((a) => `“${a.label}”`).join('; ')}` : ''
    const question = `${parsed.text}${about}`.slice(0, 4000)
    setAttached([])
    setNotes((n) => [...n, note('researcher', question)])
    void run(() =>
      window.libre.invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.chat',
        input: { question },
      }),
    )
  }

  const sources = (m: ChatMessage): MessageSource[] =>
    m.passageIds.flatMap((id, i) => {
      const s = chat.data?.sources[id]
      if (!s) return []
      return [
        {
          n: i + 1,
          id,
          title: s.title,
          detail: `Page ${s.page}`,
          quote: s.text,
          onOpen: () => open(appRoutes.paper(s.paperId as never, id as PassageId)),
        },
      ]
    })

  const doStep = (action: NonNullable<NonNullable<typeof step>['action']>) => {
    if ('open' in action.run) {
      open(action.run.open)
      return
    }
    const { command: id, arg = '' } = action.run
    const command = COMMANDS.find((c) => c.id === id)
    if (command) void runCommand(command, arg)
  }

  const jobRow = (job: Job, children: Job[]) => {
    const events = workspace.progress[job.id] ?? []
    const last = events.at(-1)
    const data = last ? readProgressData(last.data) : {}
    const live = LIVE.includes(job.status)
    const busyChildren = children.filter((c) => LIVE.includes(c.status)).length
    const area = [
      areaLabel(job.module),
      children.length > 0 &&
        `${children.length} helper ${children.length === 1 ? 'job' : 'jobs'}${busyChildren ? `, ${busyChildren} working` : ''}`,
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <AgentTask
        key={job.id}
        title={jobLabel(job.type)}
        area={area}
        state={taskState(job.status)}
        startedAt={job.createdAt}
        finishedAt={live ? null : job.updatedAt}
        steps={events.map((e) => e.message)}
        error={job.error}
        progress={
          data.done !== undefined && data.total !== undefined
            ? { done: data.done, total: data.total }
            : null
        }
        actions={
          job.status === 'running' || job.status === 'queued' ? (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => run(() => window.libre.invoke('jobs:cancel', job.id))}
            >
              Stop
            </Button>
          ) : job.status === 'failed' ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                run(() =>
                  window.libre.invoke('jobs:enqueue', {
                    module: job.module,
                    type: job.type,
                    input: job.input,
                  }),
                )
              }
            >
              Try again
            </Button>
          ) : undefined
        }
      />
    )
  }

  return (
    <Frame
      composer={
        <PromptBar
          value={draft}
          onChange={setDraft}
          onSubmit={send}
          commands={COMMANDS}
          mentions={mentions}
          attached={attached}
          onAttach={(m) => setAttached((a) => [...a, m])}
          onDetach={(id) => setAttached((a) => a.filter((x) => x.id !== id))}
          busy={thinking}
          autoFocus
          placeholder={
            state.papers
              ? 'Ask about your papers, type @ to name one, or / for commands'
              : 'Type / for commands, such as /plan'
          }
          footer={
            <>
              <span className="rounded-md bg-muted px-1.5 py-0.5">{project?.name}</span>
              {state.papers !== null && (
                <span>
                  {state.papers} {state.papers === 1 ? 'paper' : 'papers'}
                  {state.included ? `, ${state.included} included` : ''}
                </span>
              )}
            </>
          }
        />
      }
    >
      <header className="flex flex-col gap-1 pt-2">
        <h1 className="m-0 text-xl font-semibold tracking-tight">{project?.name}</h1>
        <p className="m-0 text-sm text-muted-foreground">
          {project?.topic || 'No topic yet'}
          {project?.venue ? ` · for ${project.venue}` : ''} · papers {project?.yearFrom}–
          {project?.yearTo}
        </p>
        {setup?.model !== false && (
          <ResearchFlow
            className="mt-2"
            steps={researchFlow(state, workspace.jobs).map((s) => ({
              ...s,
              onClick: () => open(s.open),
            }))}
          />
        )}
      </header>
      <ErrorNote message={error ?? respondError} />

      <ChatThread>
        {setup?.model === false && <ConnectModel onDone={onChanged} />}
        {thread.length === 0 && setup?.model !== false && (
          <AssistantMessage>
            {`This is your project’s conversation. Everything the agents do shows up here, and when an agent needs a decision, it asks you here.\n\nAsk about your papers once the library has some. Type / to see what I can start.`}
          </AssistantMessage>
        )}
        {hidden > 0 && (
          <li className="flex justify-center">
            <Button size="xs" variant="ghost-muted" onClick={() => setShown(shown + PAGE)}>
              Show {Math.min(hidden, PAGE)} earlier
            </Button>
          </li>
        )}
        {thread.slice(hidden).map((item) => {
          switch (item.kind) {
            case 'message':
              return item.message.role === 'researcher' ? (
                <UserMessage key={item.message.id} time={time(item.at)}>
                  {item.message.text}
                </UserMessage>
              ) : (
                <AssistantMessage
                  key={item.message.id}
                  label="Library"
                  sources={sources(item.message)}
                  stream={
                    item.message.createdAt > openedAt &&
                    !streamedLive(item.message, workspace.progress)
                  }
                  copy
                >
                  {item.message.text}
                </AssistantMessage>
              )
            case 'note':
              return item.note.role === 'researcher' ? (
                <UserMessage key={item.note.id} time={time(item.at)}>
                  {item.note.text}
                </UserMessage>
              ) : (
                <AssistantMessage key={item.note.id}>{item.note.text}</AssistantMessage>
              )
            case 'job':
              return jobRow(item.job, item.children)
            case 'approval':
              return (
                <ApprovalBlock
                  key={item.approval.id}
                  approval={item.approval}
                  jobs={workspace.jobs}
                  onRespond={(answer) => respond(item.approval.id, answer)}
                  open={open}
                />
              )
            case 'answered':
              return (
                <ChatNote key={`${item.approval.id}-answer`}>
                  {answeredText(item.approval)}
                </ChatNote>
              )
          }
          return null
        })}
        {live && (
          <AssistantMessage label="Library">
            {live.steps.length > 0 ? (
              <div className="flex flex-col gap-2 whitespace-normal">
                <ThinkingTrace
                  working={live.draft === null}
                  label="Looking through the library"
                  steps={live.steps}
                  icon={<PixelLoader />}
                />
                {live.draft !== null && <LiveText text={live.draft} />}
              </div>
            ) : (
              <LoadingState label="Looking through the library" since={live.job.createdAt} />
            )}
          </AssistantMessage>
        )}
        {step && (
          <SuggestionCard
            title={step.title}
            action={
              step.action
                ? { label: step.action.label, onClick: () => doStep(step.action as never) }
                : undefined
            }
          >
            {step.detail}
          </SuggestionCard>
        )}
      </ChatThread>
      <div ref={end} />
    </Frame>
  )
}
