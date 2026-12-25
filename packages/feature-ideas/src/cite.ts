import type { Paper } from '@libre/contracts'

/** "Najm et al. 2026": how a gap or an argument names a paper for people. */
export function shortCite(paper: Pick<Paper, 'authors' | 'year' | 'title'>): string {
  const last = (paper.authors[0] ?? '').trim().split(/\s+/).pop()
  if (!last) return `${paper.title.slice(0, 40)}${paper.title.length > 40 ? '…' : ''} ${paper.year}`
  return `${last}${paper.authors.length > 1 ? ' et al.' : ''} ${paper.year}`
}

const PASSAGE_ID = /\[?pas_[0-9a-f-]{36}\]?/g
/** A small model sometimes writes the rest of its JSON into the text itself. */
const JSON_REST = /[\s,.;]*\\?"?[\s,]*\\?"?(supports|attacks)\\?"\s*:[\s\S]*$/
const LABEL = /\[?\b(E\d+)\b\]?/g

/**
 * Text a model wrote, for people: passage ids and the short labels it was shown ("E3") become the
 * paper they come from, such as "(Najm et al. 2026)". An id or label nobody knows is left out.
 */
export function readableCitations(text: string, citeOf: (token: string) => string | undefined) {
  return text
    .replace(JSON_REST, '')
    .replace(PASSAGE_ID, (m) => {
      const cite = citeOf(m.replace(/^\[|\]$/g, ''))
      return cite ? `(${cite})` : ''
    })
    .replace(LABEL, (m, label: string) => {
      const cite = citeOf(label)
      return cite ? `(${cite})` : m
    })
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
}
