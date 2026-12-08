import { appRoutes, type Passage } from '@libre/contracts'
import {
  Button,
  ContextCards,
  featureCall,
  invoke,
  LoadingState,
  type SelectionAction,
  SelectionActions,
} from '@libre/ui'
import { type ReactNode, useState } from 'react'
import { useNavigate } from 'react-router'

type Found =
  | { state: 'idle' }
  | { state: 'searching'; text: string; since: number }
  | { state: 'done'; text: string; hits: { passage: Passage; title: string }[] }
  | { state: 'failed'; text: string; error: string }

const short = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text)

/**
 * Select text in the editor, then "Find support" lists the library's passages that best match it
 * (the same search agents use, so these are passages a claim may cite), and "Ask the library"
 * sends it to the Assistant as a question.
 */
export function SelectionHelp({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [found, setFound] = useState<Found>({ state: 'idle' })

  const findSupport = async (text: string) => {
    setFound({ state: 'searching', text, since: Date.now() })
    try {
      const hits = await featureCall<{ passage: Passage; title: string }[]>(
        'writing',
        'passages.search',
        { text: text.slice(0, 2000) },
      )
      setFound({ state: 'done', text, hits })
    } catch (e) {
      setFound({ state: 'failed', text, error: e instanceof Error ? e.message : String(e) })
    }
  }

  const askLibrary = async (text: string) => {
    try {
      await invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.chat',
        input: { question: `What do my papers say about this?\n\n“${text.slice(0, 3000)}”` },
      })
      navigate('/assistant')
    } catch (e) {
      setFound({ state: 'failed', text, error: e instanceof Error ? e.message : String(e) })
    }
  }

  const actions: SelectionAction[] = [
    { id: 'support', label: 'Find support', onSelect: (t) => void findSupport(t) },
    { id: 'ask', label: 'Ask the library', onSelect: (t) => void askLibrary(t) },
  ]

  return (
    <>
      <SelectionActions actions={actions}>{children}</SelectionActions>
      {found.state !== 'idle' && (
        <section
          aria-label="Passages for the selected text"
          className="wr-selection-help mt-3 flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="m-0 text-xs text-muted-foreground">
              Passages for <span className="text-foreground">“{short(found.text)}”</span>
            </p>
            <Button size="xs" variant="ghost-muted" onClick={() => setFound({ state: 'idle' })}>
              Close
            </Button>
          </div>
          {found.state === 'searching' && (
            <LoadingState label="Searching the library" since={found.since} />
          )}
          {found.state === 'failed' && (
            <p role="alert" className="m-0 text-xs text-destructive">
              {found.error}
            </p>
          )}
          {found.state === 'done' &&
            (found.hits.length === 0 ? (
              <p className="m-0 text-xs text-muted-foreground">
                No passage in this project matches. Add papers, or rephrase the claim.
              </p>
            ) : (
              <ContextCards
                header="Best matches"
                columns={2}
                chunks={found.hits.slice(0, 8).map((h) => ({
                  id: h.passage.id,
                  title: h.title,
                  meta: `Page ${h.passage.page} · ${h.passage.id}`,
                  body: h.passage.text,
                  badge: 'PDF',
                  source: 'Open at this passage',
                  onOpen: () => navigate(appRoutes.paper(h.passage.paperId, h.passage.id)),
                }))}
              />
            ))}
        </section>
      )}
    </>
  )
}
