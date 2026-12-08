import { type Paper, personAuthors } from '@libre/contracts'

// References for the export, made only from the paper records the project collected: BibTeX for
// the LaTeX export and CSL JSON for Pandoc's citeproc. Nothing here is written by a model.

const ASCII_FOLD: Record<string, string> = { ß: 'ss', æ: 'ae', ø: 'o', ł: 'l', đ: 'd', þ: 'th' }

function asciiWord(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ßæøłđþ]/gi, (c) => ASCII_FOLD[c.toLowerCase()] ?? '')
    .replace(/[^A-Za-z0-9]/g, '')
}

/** The family name of an author written as "First Last" or "Last, First". */
export function familyName(author: string): string {
  const a = author.trim()
  if (a.includes(',')) return a.split(',')[0]?.trim() ?? a
  const parts = a.split(/\s+/)
  return parts[parts.length - 1] ?? a
}

const STOP = new Set(['a', 'an', 'the', 'on', 'of', 'for', 'in', 'to', 'and', 'with', 'towards'])

/**
 * Citation keys like `vaswani2017attention`, from the first author, the year and the first word of
 * the title that is not a stop word. Keys that would repeat get a, b, c.
 */
export function citeKeys(papers: Paper[]): Map<string, string> {
  const keys = new Map<string, string>()
  const used = new Set<string>()
  for (const p of papers) {
    const author =
      asciiWord(familyName(personAuthors(p.authors)[0] ?? 'anon')).toLowerCase() || 'anon'
    const word =
      p.title
        .split(/\s+/)
        .map((w) => asciiWord(w).toLowerCase())
        .find((w) => w && !STOP.has(w)) ?? 'paper'
    const base = `${author}${p.year || 'nd'}${word}`
    let key = base
    for (let i = 0; used.has(key); i++)
      key = `${base}${String.fromCharCode(97 + (i % 26))}${i >= 26 ? i : ''}`
    used.add(key)
    keys.set(p.id, key)
  }
  return keys
}

/** Escapes the characters BibTeX and LaTeX treat specially. */
export function bibEscape(text: string): string {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([{}])/g, '\\$1')
    .replace(/([&%$#_])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/\s+/g, ' ')
    .trim()
}

function entryType(p: Paper): string {
  if (p.arxivId && !p.venue) return 'misc'
  if (!p.venue) return 'misc'
  return /conference|proceedings|workshop|symposium|\b(?:neurips|icml|iclr|acl|emnlp|cvpr|iccv|eccv|aaai|ijcai)\b/i.test(
    p.venue,
  )
    ? 'inproceedings'
    : 'article'
}

export function toBibtex(papers: Paper[], keys = citeKeys(papers)): string {
  return papers
    .map((p) => {
      const type = entryType(p)
      const fields: [string, string][] = [
        // Double braces keep the title's capitals as they are.
        ['title', `{${bibEscape(p.title)}}`],
        ['author', personAuthors(p.authors).map(bibEscape).join(' and ') || 'Anonymous'],
        ['year', String(p.year || '')],
      ]
      if (p.venue)
        fields.push([type === 'inproceedings' ? 'booktitle' : 'journal', bibEscape(p.venue)])
      if (p.doi) fields.push(['doi', p.doi])
      if (p.arxivId) {
        fields.push(['eprint', p.arxivId], ['archivePrefix', 'arXiv'])
        if (type === 'misc') fields.push(['howpublished', `arXiv:${p.arxivId}`])
      }
      if (p.pmid) fields.push(['pmid', p.pmid])
      const body = fields
        .filter(([, v]) => v)
        .map(([k, v]) => `  ${k} = {${v}}`)
        .join(',\n')
      return `@${type}{${keys.get(p.id)},\n${body}\n}`
    })
    .join('\n\n')
}

function cslName(author: string): { family: string; given?: string } | { literal: string } {
  const a = author.trim()
  if (a.includes(',')) {
    const [family, given] = a.split(',', 2).map((s) => s.trim())
    return given ? { family: family ?? a, given } : { family: family ?? a }
  }
  const parts = a.split(/\s+/)
  if (parts.length === 1) return { literal: a }
  return { family: parts[parts.length - 1] as string, given: parts.slice(0, -1).join(' ') }
}

/** CSL JSON, the format Pandoc's citeproc reads. */
export function toCslJson(papers: Paper[], keys = citeKeys(papers)): object[] {
  return papers.map((p) => {
    const type = entryType(p)
    return {
      id: keys.get(p.id),
      type:
        type === 'inproceedings'
          ? 'paper-conference'
          : type === 'article'
            ? 'article-journal'
            : 'article',
      title: p.title,
      author: personAuthors(p.authors).map(cslName),
      ...(p.year ? { issued: { 'date-parts': [[p.year]] } } : {}),
      ...(p.venue ? { 'container-title': p.venue } : {}),
      ...(p.doi ? { DOI: p.doi } : {}),
      ...(p.arxivId && !p.venue ? { publisher: 'arXiv', number: `arXiv:${p.arxivId}` } : {}),
      ...(p.pmid ? { PMID: p.pmid } : {}),
    }
  })
}
