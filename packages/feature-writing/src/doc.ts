// Plain functions over the editor's TipTap JSON, for the worker (drafting, checks, export). They
// never import TipTap or React, so the worker does not load the editor.

export interface DocNode {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  content?: DocNode[]
}

/** A piece of a drafted section: connecting text, or a claim tied to its sources. */
export type DraftBlock =
  | { kind: 'text'; text: string }
  | {
      kind: 'claim'
      claimId: string
      text: string
      passageIds: string[]
      runIds: string[]
      proofIds?: string[]
    }

/**
 * A section document from drafted blocks. Text is marked as AI text, which stays highlighted in
 * the editor until the researcher accepts it. Claims become locked claim blocks.
 */
export function docFromBlocks(blocks: DraftBlock[]): DocNode {
  const content: DocNode[] = blocks.map((b) =>
    b.kind === 'text'
      ? {
          type: 'paragraph',
          content: b.text ? [{ type: 'text', text: b.text, marks: [{ type: 'aiHighlight' }] }] : [],
        }
      : {
          type: 'claimBlock',
          attrs: {
            claimId: b.claimId,
            text: b.text,
            passageIds: b.passageIds,
            runIds: b.runIds,
            proofIds: b.proofIds ?? [],
            status: 'unchecked',
          },
        },
  )
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph', content: [] }] }
}

/** A table or a figure: a block with a caption that is not text to edit in place. */
export type Exhibit =
  | { kind: 'table'; caption: string; rows: string[][]; runIds: string[] }
  | { kind: 'figure'; caption: string; file: string }

const str = (value: unknown) => (typeof value === 'string' ? value : '')

function exhibitOf(node: DocNode): Exhibit | null {
  const a = node.attrs ?? {}
  if (node.type === 'figureBlock') {
    return { kind: 'figure', caption: str(a.caption), file: str(a.file) }
  }
  if (node.type !== 'tableBlock') return null
  const rows = (Array.isArray(a.rows) ? a.rows : []).map((row) =>
    (Array.isArray(row) ? row : []).map((cell) => String(cell ?? '')),
  )
  const runIds = (Array.isArray(a.runIds) ? a.runIds : []).filter((x) => typeof x === 'string')
  return { kind: 'table', caption: str(a.caption), rows, runIds }
}

function visit(doc: unknown, see: (node: DocNode) => boolean | undefined): void {
  const node = doc as DocNode | null
  if (!node || typeof node !== 'object' || see(node) === false) return
  for (const child of node.content ?? []) visit(child, see)
}

/** The tables and figures of a document, in order. */
export function docExhibits(doc: unknown): Exhibit[] {
  const out: Exhibit[] = []
  visit(doc, (node) => {
    const exhibit = exhibitOf(node)
    if (exhibit) out.push(exhibit)
    return !exhibit
  })
  return out
}

/** Text outside the claims, one entry per paragraph or caption. Headings and code are left out. */
export function docProse(doc: unknown): string[] {
  const out: string[] = []
  visit(doc, (node) => {
    if (node.type === 'claimBlock' || node.type === 'heading' || node.type === 'codeBlock') {
      return false
    }
    const exhibit = exhibitOf(node)
    if (exhibit) {
      out.push(exhibit.caption)
      return false
    }
    if (node.type !== 'paragraph') return true
    out.push(docText({ type: 'doc', content: [node] }))
    return false
  })
  return out.filter((text) => text.trim())
}

/** How many pieces of text still carry the mark of AI text that nobody accepted. */
export function aiTextCount(doc: unknown): number {
  let count = 0
  visit(doc, (node) => {
    if (node.type === 'text' && node.marks?.some((m) => m.type === 'aiHighlight')) count++
    return true
  })
  return count
}

const BLOCKS = new Set([
  'paragraph',
  'heading',
  'listItem',
  'blockquote',
  'codeBlock',
  'claimBlock',
])

/** The text a reader sees, one block per line. Claims count with their text. */
export function docText(doc: unknown): string {
  const lines: string[] = []
  const walk = (node: DocNode, line: string[]): void => {
    if (node.type === 'claimBlock') {
      const text = typeof node.attrs?.text === 'string' ? node.attrs.text : ''
      if (text) lines.push(text)
      return
    }
    const exhibit = exhibitOf(node)
    if (exhibit) {
      if (exhibit.caption) lines.push(exhibit.caption)
      if (exhibit.kind === 'table') lines.push(...exhibit.rows.map((row) => row.join(' ')))
      return
    }
    if (node.type === 'text' && node.text) line.push(node.text)
    if (node.type === 'hardBreak') line.push(' ')
    const own = node.type !== undefined && BLOCKS.has(node.type) ? [] : line
    for (const child of node.content ?? []) walk(child, own)
    if (own !== line && own.length) lines.push(own.join(''))
  }
  const root: string[] = []
  walk(doc as DocNode, root)
  if (root.length) lines.push(root.join(''))
  return lines.join('\n')
}

export const countWords = (text: string) =>
  (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length

/** Sentences of a text, for the similarity check. */
/** A sentence ends at ".", "!" or "?" and a space, but not after "et al.", "e.g.", "Fig." and such. */
const SENTENCE_END =
  /(?<=[.!?])(?<!\b(?:al|e\.g|i\.e|vs|cf|approx|Fig|fig|Figs|Eq|eq|Sec|sec|Tab|No|Dr|Mr|Ms)\.)\s+|\n+/

export function sentences(text: string): string[] {
  return text
    .split(SENTENCE_END)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Text that Pandoc prints as it is. */
export function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]#<>|$@^~])/g, '\\$1')
}

function inline(nodes: DocNode[] | undefined): string {
  return (nodes ?? [])
    .map((n) => {
      if (n.type === 'hardBreak') return '\\\n'
      if (n.type !== 'text' || !n.text) return ''
      let t = escapeMarkdown(n.text)
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') t = `**${t}**`
        else if (m.type === 'italic') t = `*${t}*`
        else if (m.type === 'code') t = `\`${n.text.replace(/`/g, '')}\``
      }
      return t
    })
    .join('')
}

/**
 * Pandoc Markdown for one section. A claim is written as its text with its sources as citations,
 * `[@key1; @key2]`, where `citeKey` turns a passage id into the key of its paper. Run ids are not
 * cited: their numbers are in the text, and the method section describes the runs. A theorem is
 * named by `theoremName`, such as "Theorem A1", which the appendix prints in full.
 */
export function docToMarkdown(
  doc: unknown,
  citeKey: (passageId: string) => string | undefined,
  theoremName: (proofId: string) => string | undefined = () => undefined,
): string {
  const out: string[] = []
  const block = (node: DocNode, prefix = ''): void => {
    switch (node.type) {
      case 'paragraph': {
        const text = inline(node.content)
        if (text.trim()) out.push(prefix + text)
        return
      }
      case 'heading': {
        const level = Math.min(6, Math.max(2, Number(node.attrs?.level ?? 2) + 1))
        out.push(`${'#'.repeat(level)} ${inline(node.content)}`)
        return
      }
      case 'claimBlock': {
        const text = typeof node.attrs?.text === 'string' ? node.attrs.text : ''
        const ids = Array.isArray(node.attrs?.passageIds) ? (node.attrs.passageIds as string[]) : []
        const keys = [...new Set(ids.map(citeKey).filter((k): k is string => Boolean(k)))]
        const cite = keys.length ? ` [${keys.map((k) => `@${k}`).join('; ')}]` : ''
        const proofs = Array.isArray(node.attrs?.proofIds) ? (node.attrs.proofIds as string[]) : []
        const names = proofs.map(theoremName).filter((n): n is string => Boolean(n))
        const theorems = names.length ? ` (${names.join(', ')})` : ''
        out.push(`${prefix}${escapeMarkdown(text).replace(/\.\s*$/, '')}${cite}${theorems}.`)
        return
      }
      case 'tableBlock': {
        const table = exhibitOf(node)
        if (table?.kind !== 'table' || table.rows.length === 0) return
        const width = Math.max(...table.rows.map((row) => row.length))
        const line = (row: string[]) =>
          `| ${Array.from({ length: width }, (_, i) => escapeMarkdown(row[i] ?? '').replace(/\s+/g, ' ')).join(' | ')} |`
        const [head = [], ...body] = table.rows
        const rule = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`
        out.push([line(head), rule, ...body.map(line)].join('\n'))
        if (table.caption) out.push(`Table: ${escapeMarkdown(table.caption)}`)
        return
      }
      case 'figureBlock': {
        const figure = exhibitOf(node)
        if (figure?.kind !== 'figure' || !figure.file) return
        out.push(`![${escapeMarkdown(figure.caption)}](${figure.file})`)
        return
      }
      case 'bulletList':
      case 'orderedList':
        for (const [i, item] of (node.content ?? []).entries()) {
          const mark = node.type === 'bulletList' ? '- ' : `${i + 1}. `
          for (const child of item.content ?? []) block(child, mark)
        }
        return
      case 'blockquote':
        for (const child of node.content ?? []) block(child, '> ')
        return
      case 'codeBlock':
        out.push(`\`\`\`\n${(node.content ?? []).map((c) => c.text ?? '').join('')}\n\`\`\``)
        return
      default:
        for (const child of node.content ?? []) block(child, prefix)
    }
  }
  block(doc as DocNode)
  return out.join('\n\n')
}
