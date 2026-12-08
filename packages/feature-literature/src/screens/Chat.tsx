import { appRoutes, type Job, type PassageId } from '@libre/contracts'
import {
  Alert,
  AssistantMessage,
  Button,
  ChatThread,
  featureCall,
  Icon,
  invoke,
  LiveText,
  LoadingState,
  type MessageSource,
  PixelLoader,
  PromptBar,
  ThinkingTrace,
  UserMessage,
  useFeatureCall,
  useJobProgress,
  useJobs,
} from '@libre/ui'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { ChatAnswer } from '../types'

const LIVE = new Set<Job['status']>(['queued', 'running'])

const EXAMPLES = [
  'Which datasets do the included papers use?',
  'What methods come up most often?',
  'Where do the papers disagree?',
]

const time = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const draftOf = (data: unknown): string | null => {
  const draft = (data as { draft?: unknown } | undefined)?.draft
  return typeof draft === 'string' ? draft : null
}

/**
 * "Ask the library": questions about the project's papers, answered only from stored passages.
 * While an answer is on its way the thread shows what the agent is doing, then the answer as the
 * model writes it. Each answer links to the passages it cites, which open in the viewer.
 */
export function Chat() {
  const { data, error } = useFeatureCall<ChatAnswer>('literature', 'chat.list', undefined, {
    topics: ['chat'],
  })
  const jobs = useJobs()
  const navigate = useNavigate()
  const [question, setQuestion] = useState('')
  const [sendError, setSendError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [openedAt] = useState(() => Date.now())
  const end = useRef<HTMLDivElement>(null)

  const messages = data?.messages ?? []
  const answered = new Set(
    messages.filter((m) => m.role === 'assistant').map((m) => m.id.replace(/:a$/, '')),
  )
  const chats = jobs.filter((j) => j.type === 'literature.chat')
  const live = chats.find((j) => LIVE.has(j.status) && !answered.has(j.id))
  const failed = chats.findLast((j) => j.status === 'failed')
  const lastFailed = failed && failed === chats.at(-1) ? failed : undefined

  const events = useJobProgress(live?.id)
  const steps = events.filter((e) => draftOf(e.data) === null).map((e) => e.message)
  const draft = draftOf(events.at(-1)?.data)
  const [streamed, setStreamed] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    if (live && draft !== null) setStreamed((s) => (s.has(live.id) ? s : new Set(s).add(live.id)))
  }, [live, draft])

  // Follow the conversation as it grows, also while an answer is being written.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the thread grows
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' })
  }, [messages.length, live?.id, steps.length, draft?.length])

  const send = async (text = question) => {
    const q = text.trim()
    if (!q || live || sending) return
    setSendError(null)
    setSending(true)
    try {
      await invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.chat',
        input: { question: q },
      })
      setQuestion('')
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }

  const sourcesOf = (m: ChatAnswer['messages'][number]): MessageSource[] =>
    m.passageIds.flatMap((id, i) => {
      const s = data?.sources[id]
      if (!s) return []
      return [
        {
          n: i + 1,
          id,
          title: s.title,
          detail: s.page === 0 ? 'Abstract' : `Page ${s.page}`,
          quote: s.text,
          onOpen: () => navigate(appRoutes.paper(s.paperId, id as PassageId)),
        },
      ]
    })

  const empty = messages.length === 0 && !live

  return (
    <section className="lit-chat mx-auto flex min-h-full w-full max-w-3xl flex-col">
      <header className="flex items-start justify-between gap-4 pb-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-2xl font-semibold tracking-tight">Ask the library</h1>
          <p className="m-0 text-sm text-muted-foreground">
            Answers use only the passages of papers in this project, and cite them.
          </p>
        </div>
        {messages.length > 0 && (
          <Button
            variant="ghost-muted"
            size="sm"
            disabled={live !== undefined}
            onClick={() => void featureCall('literature', 'chat.clear')}
          >
            <Icon.Trash2 aria-hidden />
            Clear
          </Button>
        )}
      </header>

      {error && <Alert variant="error">{error}</Alert>}

      <div className="flex flex-1 flex-col gap-5 py-2">
        {empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-5 py-16 text-center">
            <span className="flex size-11 items-center justify-center rounded-xl border border-border bg-muted">
              <Icon.MessagesSquare className="size-5" aria-hidden />
            </span>
            <div className="flex flex-col gap-1">
              <p className="m-0 font-medium">No questions yet</p>
              <p className="m-0 text-sm text-muted-foreground">
                Ask about the papers in this project. Every answer cites the passages it uses.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => void send(e)}
                  className="rounded-full border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ChatThread>
            {messages.map((m) =>
              m.role === 'researcher' ? (
                <UserMessage key={m.id} time={time(m.createdAt)}>
                  {m.text}
                </UserMessage>
              ) : (
                <AssistantMessage
                  key={m.id}
                  label="Library"
                  sources={sourcesOf(m)}
                  stream={m.createdAt > openedAt && !streamed.has(m.id.replace(/:a$/, ''))}
                  copy
                >
                  {m.text}
                </AssistantMessage>
              ),
            )}
            {live && (
              <AssistantMessage label="Library">
                <div className="flex flex-col gap-2 whitespace-normal">
                  {steps.length > 0 ? (
                    <ThinkingTrace
                      working={draft === null}
                      label={
                        live.status === 'queued'
                          ? 'Waiting to start'
                          : 'Looking through the library'
                      }
                      doneLabel="Read the library"
                      steps={steps}
                      icon={<PixelLoader />}
                      defaultOpen
                    />
                  ) : (
                    <LoadingState
                      label={
                        live.status === 'queued'
                          ? 'Waiting to start'
                          : 'Looking through the library'
                      }
                      since={live.createdAt}
                    />
                  )}
                  {draft !== null && <LiveText text={draft} />}
                </div>
              </AssistantMessage>
            )}
          </ChatThread>
        )}
        {lastFailed?.error && !live && (
          <Alert variant="error">The last answer failed: {lastFailed.error}</Alert>
        )}
        <div ref={end} />
      </div>

      <div className="sticky bottom-0 bg-gradient-to-t from-background via-background to-background/0 pt-4 pb-1">
        {sendError && (
          <Alert variant="error" className="mb-2">
            {sendError}
          </Alert>
        )}
        <PromptBar
          value={question}
          onChange={setQuestion}
          onSubmit={() => void send()}
          busy={live !== undefined || sending}
          placeholder={
            live
              ? 'Wait for the answer, then ask a follow-up'
              : 'Ask about the papers in this project'
          }
          footer={
            <span className="flex items-center gap-1.5">
              {live ? (
                <>
                  <PixelLoader variant="dots" className="scale-75" />
                  Answering…
                </>
              ) : (
                'Answers cite only your papers'
              )}
            </span>
          }
        />
      </div>
    </section>
  )
}
