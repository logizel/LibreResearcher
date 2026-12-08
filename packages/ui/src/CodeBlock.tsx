import { Check, Code2, Copy } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from './cn'

// A code panel: a header with the file name and Copy, then numbered lines with light syntax
// colors, or a unified diff with green and red rows. Adapted from Beautiful UI's Code Block
// (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md); no demo data is used.

export type CodeLanguage = 'code' | 'json' | 'diff' | 'text'

const KEYWORDS = new Set(
  (
    'import from export default async function const let var await return if elif else for ' +
    'while new throw try catch except finally def class with as in not and or is lambda pass ' +
    'yield null None true True false False undefined'
  ).split(' '),
)

/** Strings, comments, numbers, keywords and function names, in that order of priority. */
const TOKEN =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|#.*$|\/\/.*$|\b\d+(?:\.\d+)?(?:e-?\d+)?\b|\b[A-Za-z_$][\w$]*\b(?=\s*\()|\b[A-Za-z_]+\b)/g

function highlight(line: string, language: CodeLanguage): ReactNode {
  if (language === 'text') return line
  const nodes: ReactNode[] = []
  let last = 0
  let k = 0
  for (const m of line.matchAll(TOKEN)) {
    const t = m[0]
    const idx = m.index ?? 0
    let cls: string | null = null
    if (/^["'`]/.test(t)) {
      // In JSON a string before a colon is a key.
      const key = language === 'json' && /^\s*:/.test(line.slice(idx + t.length))
      cls = key ? 'text-info' : 'text-success'
    } else if (t.startsWith('#') || t.startsWith('//')) {
      if (language === 'json') continue
      cls = 'italic text-muted-foreground'
    } else if (/^\d/.test(t)) cls = 'text-warning-text'
    else if (KEYWORDS.has(t)) cls = 'text-info'
    else if (
      /\(/.test(
        line
          .slice(idx + t.length)
          .trimStart()
          .slice(0, 1),
      )
    )
      cls = 'font-medium'
    if (!cls) continue
    if (idx > last) nodes.push(line.slice(last, idx))
    nodes.push(
      <span key={k++} className={cls}>
        {t}
      </span>,
    )
    last = idx + t.length
  }
  if (last < line.length) nodes.push(line.slice(last))
  return nodes
}

interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'hunk'
  text: string
  n: number | null
}

/** Reads a unified diff. File headers ("---", "+++", "diff --git") are dropped. */
export function parseDiff(diff: string): DiffLine[] {
  const out: DiffLine[] = []
  let oldN = 0
  let newN = 0
  for (const line of diff.replace(/\n$/, '').split('\n')) {
    if (/^(diff --git|index |--- |\+\+\+ )/.test(line)) continue
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
    if (hunk) {
      oldN = Number(hunk[1])
      newN = Number(hunk[2])
      out.push({ kind: 'hunk', text: line, n: null })
    } else if (line.startsWith('+')) out.push({ kind: 'add', text: line.slice(1), n: newN++ })
    else if (line.startsWith('-')) out.push({ kind: 'del', text: line.slice(1), n: oldN++ })
    else {
      oldN++
      out.push({ kind: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line, n: newN++ })
    }
  }
  return out
}

/** Red diagonal stripes on removed lines, so they read without color too. */
const HATCH =
  'repeating-linear-gradient(45deg, var(--destructive) 0, var(--destructive) 1.5px, transparent 1.5px, transparent 3px)'

/**
 * Code, JSON, a log or a diff, with line numbers and a Copy button.
 *
 * ```tsx
 * <CodeBlock code={JSON.stringify(payload, null, 2)} language="json" filename="plan.json" />
 * <CodeBlock code={run.diff} language="diff" filename="method.py" />
 * ```
 */
export function CodeBlock({
  code,
  language = 'code',
  filename,
  className,
  maxHeight = '20rem',
  numbers = true,
  label,
}: {
  code: string
  language?: CodeLanguage
  filename?: string
  className?: string
  /** The body scrolls past this height. */
  maxHeight?: string
  /** Show line numbers. */
  numbers?: boolean
  /** For screen readers, when there is no file name. */
  label?: string
}) {
  const [copied, setCopied] = useState(false)
  const isDiff = language === 'diff'
  const lines = code.replace(/\n$/, '').split('\n')
  const diff = isDiff ? parseDiff(code) : []
  const added = diff.filter((l) => l.kind === 'add').length
  const removed = diff.filter((l) => l.kind === 'del').length
  const gutter = `${Math.max(2, String(lines.length).length) + 1}ch`

  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <figure
      aria-label={label ?? filename}
      className={cn(
        'm-0 w-full overflow-hidden rounded-lg border border-border bg-card shadow-xs',
        className,
      )}
    >
      <figcaption className="flex h-9 items-center gap-2 border-b border-border px-3 text-xs">
        <Code2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-mono text-foreground/90">
          {filename ?? (isDiff ? 'diff' : language)}
        </span>
        {isDiff && (
          <span className="ml-1 inline-flex items-center gap-1.5 font-mono tabular-nums">
            <span className="text-success">+{added}</span>
            <span className="text-destructive">−{removed}</span>
          </span>
        )}
        <button
          type="button"
          aria-label={copied ? 'Copied' : 'Copy code'}
          onClick={copy}
          className={cn(
            '-mr-1.5 ml-auto flex h-6 items-center gap-1 rounded-md px-1.5 font-medium transition-colors hover:bg-accent',
            copied ? 'text-success' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {copied ? <Check className="size-3" strokeWidth={3} /> : <Copy className="size-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </figcaption>

      <div
        className="overflow-auto py-2 font-mono text-xs leading-[1.65] text-foreground/85"
        style={{ maxHeight }}
      >
        {isDiff
          ? diff.map((l, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: lines of a fixed text
                key={i}
                className={cn(
                  'relative grid items-start',
                  l.kind === 'add' && 'bg-success/10',
                  l.kind === 'del' && 'bg-destructive/10',
                  l.kind === 'hunk' && 'bg-muted text-muted-foreground',
                )}
                style={{ gridTemplateColumns: `${gutter} minmax(0,1fr)` }}
              >
                {(l.kind === 'add' || l.kind === 'del') && (
                  <span
                    aria-hidden
                    className="absolute inset-y-0 left-0 w-[3px]"
                    style={{ background: l.kind === 'add' ? 'var(--success)' : HATCH }}
                  />
                )}
                <span
                  className={cn(
                    'select-none pr-2 text-right text-[11px] tabular-nums',
                    l.kind === 'add'
                      ? 'text-success'
                      : l.kind === 'del'
                        ? 'text-destructive'
                        : 'text-muted-foreground/70',
                  )}
                >
                  {l.n ?? ''}
                </span>
                <code className="whitespace-pre-wrap break-words pr-3">
                  <span className="sr-only">
                    {l.kind === 'add' ? 'added: ' : l.kind === 'del' ? 'removed: ' : ''}
                  </span>
                  {l.kind === 'hunk' ? l.text : highlight(l.text, 'code')}
                </code>
              </div>
            ))
          : lines.map((line, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: lines of a fixed text
                key={i}
                className="grid items-start"
                style={{ gridTemplateColumns: numbers ? `${gutter} minmax(0,1fr)` : '0 1fr' }}
              >
                <span className="select-none pr-2 text-right text-[11px] tabular-nums text-muted-foreground/70">
                  {numbers ? i + 1 : ''}
                </span>
                <code className={cn('whitespace-pre-wrap break-words pr-3', !numbers && 'pl-3')}>
                  {highlight(line, language)}
                </code>
              </div>
            ))}
      </div>
    </figure>
  )
}
