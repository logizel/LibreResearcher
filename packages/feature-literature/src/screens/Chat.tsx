import { appRoutes, type PassageId } from '@libre/contracts'
import {
  Alert,
  Button,
  Card,
  EmptyState,
  featureCall,
  invoke,
  Textarea,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import type { ChatAnswer } from '../types'

const ACTIVE = new Set(['queued', 'running'])

/**
 * "Ask the library": questions about the project's papers, answered only from stored passages.
 * Each answer links to the passages it cites, which open in the PDF viewer.
 */
export function Chat() {
  const { data, error } = useFeatureCall<ChatAnswer>('literature', 'chat.list', undefined, {
    topics: ['chat'],
  })
  const jobs = useJobs()
  const [question, setQuestion] = useState('')
  const [sendError, setSendError] = useState<string | null>(null)
  const thinking = jobs.some((j) => j.type === 'literature.chat' && ACTIVE.has(j.status))
  const failed = jobs.find((j) => j.type === 'literature.chat' && j.status === 'failed')

  const send = async (e: FormEvent) => {
    e.preventDefault()
    const text = question.trim()
    if (!text) return
    setSendError(null)
    try {
      await invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.chat',
        input: { question: text },
      })
      setQuestion('')
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
    }
  }

  const messages = data?.messages ?? []

  return (
    <section className="lit-chat mx-auto flex max-w-3xl flex-col gap-4">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Ask the library</h1>
          <p className="text-sm text-muted-foreground">
            Answers use only the passages of papers in this project, and cite them.
          </p>
        </div>
        {messages.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void featureCall('literature', 'chat.clear')}
          >
            Clear
          </Button>
        )}
      </header>

      {error && <Alert variant="error">{error}</Alert>}
      {failed?.error && !thinking && (
        <Alert variant="error">The last answer failed: {failed.error}</Alert>
      )}

      {messages.length === 0 ? (
        <EmptyState title="No questions yet">
          Ask something like "Which datasets do the included papers use?"
        </EmptyState>
      ) : (
        <ol className="flex flex-col gap-3" aria-label="Conversation">
          {messages.map((m) => (
            <li key={m.id}>
              <Card className={m.role === 'researcher' ? 'bg-muted' : ''}>
                <div className="p-3 text-sm">
                  <p className="mb-1 text-xs font-medium text-muted-foreground">
                    {m.role === 'researcher' ? 'You' : 'Library'}
                  </p>
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.passageIds.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-1" aria-label="Sources">
                      {m.passageIds.map((id) => (
                        <Source key={id} id={id} source={data?.sources[id]} />
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ol>
      )}
      {thinking && <p className="text-sm text-muted-foreground">Looking through the library…</p>}

      <form className="flex flex-col gap-2" onSubmit={(e) => void send(e)}>
        <Textarea
          aria-label="Question"
          placeholder="Ask about the papers in this project"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        {sendError && <Alert variant="error">{sendError}</Alert>}
        <div>
          <Button type="submit" variant="primary" disabled={!question.trim() || thinking}>
            Ask
          </Button>
        </div>
      </form>
    </section>
  )
}

function Source({
  id,
  source,
}: {
  id: PassageId
  source: ChatAnswer['sources'][string] | undefined
}) {
  if (!source) return <li className="text-xs text-muted-foreground">{id}</li>
  return (
    <li className="text-xs">
      <Link className="underline" to={appRoutes.paper(source.paperId, id)} title={source.text}>
        {source.title}, page {source.page}
      </Link>
    </li>
  )
}
