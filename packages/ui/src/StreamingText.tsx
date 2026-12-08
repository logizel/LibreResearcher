import { Check, Copy } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from './cn'

// An answer that streams in word by word, each word coming out of a blur, with its citations as
// small chips in the text. Adapted from Beautiful UI's Streaming Text
// (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md); no demo data is used.

export interface Citation {
  /** The number on the chip, such as 1. */
  n: number
  /** The id the model wrote in the text, such as a passage id. `[n]` in the text also matches. */
  id?: string
  title?: string
  onOpen?: () => void
}

export type StreamPart =
  | { kind: 'text'; text: string }
  | { kind: 'cite'; citation: Citation }
  | { kind: 'unknown'; id: string }

/** Any of the app's ids, such as `pas_0193…`. Models sometimes write them bare, sometimes in brackets. */
const ID = '[a-z]{3}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const REF = `(?:${ID}|\\d{1,3})`
/** A bracket group of ids or numbers, like "[pas_…, pas_…]" or "(1; 2)", or one bare id. */
const CITE = new RegExp(
  `\\s?[\\[(]\\s*(${REF}(?:\\s*[,;]\\s*${REF})*)\\s*[\\])]|\\s?\\b(${ID})\\b`,
  'gi',
)

/**
 * Splits an answer into words and citation chips. Ids that match a citation become its chip;
 * other ids become an "unknown" part, so a raw id never shows. A bracketed number that matches
 * no citation stays as text, since "(2019)" or "[3]" may be ordinary words.
 */
export function splitCitations(text: string, citations: Citation[]): StreamPart[] {
  const byId = new Map(citations.filter((c) => c.id).map((c) => [c.id?.toLowerCase(), c]))
  const byN = new Map(citations.map((c) => [String(c.n), c]))
  const parts: StreamPart[] = []
  let last = 0
  for (const m of text.matchAll(CITE)) {
    const refs = (m[1] ?? m[2] ?? '').split(/\s*[,;]\s*/).filter(Boolean)
    const found: StreamPart[] = refs.map((r) => {
      const c = /^\d+$/.test(r) ? byN.get(r) : byId.get(r.toLowerCase())
      if (c) return { kind: 'cite', citation: c }
      return /^\d+$/.test(r) ? { kind: 'text', text: r } : { kind: 'unknown', id: r }
    })
    // "(2019)" and other plain numbers in brackets are words, not citations.
    if (found.every((p) => p.kind === 'text')) continue
    const idx = m.index ?? 0
    if (idx > last) parts.push({ kind: 'text', text: text.slice(last, idx) })
    parts.push(...found.filter((p) => p.kind !== 'text'))
    last = idx + m[0].length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

/** Each text part split into words, keeping the spaces and line breaks after each word. */
function toTokens(parts: StreamPart[]): StreamPart[] {
  return parts.flatMap((p): StreamPart[] =>
    p.kind === 'text'
      ? (p.text.match(/\s+|\S+\s*/g) ?? []).map((w) => ({ kind: 'text', text: w }))
      : [p],
  )
}

/** Plain text for the clipboard: chips become "[1]". */
export function plainText(parts: StreamPart[]): string {
  return parts
    .map((p) =>
      p.kind === 'text' ? p.text : p.kind === 'cite' ? ` [${p.citation.n}]` : ' [source?]',
    )
    .join('')
}

/** A whole answer takes about this long to stream, however long it is. */
const STREAM_MS = 2200
const TICK_MS = 30

function CiteChip({ citation }: { citation: Citation }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        citation.onOpen?.()
      }}
      disabled={!citation.onOpen}
      title={citation.title}
      aria-label={`Source ${citation.n}${citation.title ? `: ${citation.title}` : ''}`}
      className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px animate-lr-pop-in items-center justify-center rounded-[5px] bg-muted px-1 align-middle font-mono text-[10.5px] tabular-nums text-foreground/80 shadow-[inset_0_0_0_1px_var(--border)] transition-colors enabled:hover:bg-accent enabled:hover:text-foreground"
    >
      {citation.n}
    </button>
  )
}

/**
 * Text that streams in once when `animate` is true, then shows a Copy action. Click the text to
 * show it all at once.
 *
 * ```tsx
 * <StreamingText text={answer} animate={isNew} citations={[{ n: 1, id: 'pas_…', onOpen }]} />
 * ```
 */
export function StreamingText({
  text,
  citations = [],
  animate = false,
  onDone,
  className,
  copy = true,
}: {
  text: string
  citations?: Citation[]
  /** Stream the text in. Off for answers loaded from history. */
  animate?: boolean
  onDone?: () => void
  className?: string
  /** Show the Copy action once the text is complete. */
  copy?: boolean
}) {
  const parts = useMemo(() => splitCitations(text, citations), [text, citations])
  const tokens = useMemo(() => toTokens(parts), [parts])
  const [count, setCount] = useState(animate ? 0 : tokens.length)
  const [copied, setCopied] = useState(false)
  const done = count >= tokens.length
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  useEffect(() => {
    if (done) {
      doneRef.current?.()
      return
    }
    const step = Math.max(1, Math.ceil(tokens.length / (STREAM_MS / TICK_MS)))
    const t = setInterval(() => setCount((c) => Math.min(tokens.length, c + step)), TICK_MS)
    return () => clearInterval(t)
  }, [done, tokens.length])

  const doCopy = () => {
    void navigator.clipboard?.writeText(plainText(parts).trim()).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: a shortcut; the text also finishes by itself */}
      <div
        className="whitespace-pre-wrap text-sm leading-relaxed text-foreground"
        onClick={() => setCount(tokens.length)}
        aria-busy={!done}
      >
        {tokens.slice(0, count).map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: tokens of a fixed text, in order
          <Fragment key={i}>
            {p.kind === 'text' ? (
              <span className={animate ? 'animate-lr-blur-in' : undefined}>{p.text}</span>
            ) : p.kind === 'cite' ? (
              <CiteChip citation={p.citation} />
            ) : (
              <span
                title={`This answer named ${p.id}, which was not among the passages it was shown.`}
                className="mx-0.5 inline-flex h-[18px] -translate-y-px items-center rounded-[5px] bg-warning/15 px-1 align-middle font-mono text-[10.5px] text-warning-text"
              >
                ?
              </span>
            )}
          </Fragment>
        ))}
        {!done && (
          <span
            aria-hidden
            className="ml-0.5 inline-block h-3.5 w-0.5 translate-y-0.5 animate-lr-caret rounded-full bg-foreground"
          />
        )}
      </div>
      {copy && (
        <div
          className={cn(
            'flex items-center gap-0.5 transition-opacity duration-300',
            done ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <button
            type="button"
            onClick={doCopy}
            aria-label={copied ? 'Copied' : 'Copy answer'}
            className={cn(
              'flex h-6 items-center gap-1 rounded-md px-1.5 text-xs transition-colors hover:bg-accent',
              copied ? 'text-success' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
    </div>
  )
}

/** The end of an answer that stops inside a citation, such as " [pas_0193" or "(pas_". */
const PARTIAL_CITE =
  /\s?(?:[[(]\s*(?:[a-z]{1,3}(?:_[0-9a-f-]*(?:\s*[,;]\s*[a-z0-9_-]*)*)?)?|\b[a-z]{3}_[0-9a-f-]*)$/i

/**
 * The text of an answer still being written, for reading: citations of ids are left out (they
 * become chips once the answer is complete), and so is a citation cut off at the end.
 */
export function liveText(text: string): string {
  return text.replace(CITE, (m) => (/[a-z]{3}_/i.test(m) ? '' : m)).replace(PARTIAL_CITE, '')
}

/**
 * An answer while the model is still writing it, with a blinking caret at the end. Show the
 * finished answer with `StreamingText` (no animation) once it arrives.
 *
 * ```tsx
 * <LiveText text={draftSoFar} />
 * ```
 */
export function LiveText({ text, className }: { text: string; className?: string }) {
  return (
    <div
      className={cn('whitespace-pre-wrap text-sm leading-relaxed text-foreground', className)}
      aria-busy
    >
      {liveText(text)}
      <span
        aria-hidden
        className="ml-0.5 inline-block h-3.5 w-0.5 translate-y-0.5 animate-lr-caret rounded-full bg-foreground"
      />
    </div>
  )
}
