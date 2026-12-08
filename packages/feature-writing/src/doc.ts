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
  | { kind: 'claim'; claimId: string; text: string; passageIds: string[]; runIds: string[] }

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
            status: 'unchecked',
          },
        },
  )
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph', content: [] }] }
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

function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]#<>|])/g, '\\$1')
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
 * cited: their numbers are in the text, and the method section describes the runs.
 */
export function docToMarkdown(
  doc: unknown,
  citeKey: (passageId: string) => string | undefined,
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
        out.push(`${prefix}${escapeMarkdown(text).replace(/\.\s*$/, '')}${cite}.`)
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
