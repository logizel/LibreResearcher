import { type Paper, type Passage, personAuthors, type Run } from '@libre/contracts'

/** "Najm et al. 2026": how the draft and the editor name a paper. */
export function shortCite(paper: Pick<Paper, 'authors' | 'year' | 'title'>): string {
  const authors = personAuthors(paper.authors)
  const last = (authors[0] ?? '').trim().split(/\s+/).pop()
  if (!last) {
    const title = paper.title.length > 40 ? `${paper.title.slice(0, 39).trimEnd()}…` : paper.title
    return `${title} ${paper.year}`
  }
  return `${last}${authors.length > 1 ? ' et al.' : ''} ${paper.year}`
}

/** A cited passage for people: "Najm et al. 2026 · p. 3", or "· abstract" for page 0. */
export function passageLabel(passage: Passage, paper?: Paper): string {
  const where = passage.page === 0 ? 'abstract' : `p. ${passage.page}`
  return `${paper ? shortCite(paper) : 'Unknown paper'} · ${where}`
}

/** A cited run for people: "Run 5 · kept", numbered in the order the runs started. */
export function runLabel(run: Run, runs: Run[]): string {
  const order = [...runs]
    .sort((a, b) => a.startedAt - b.startedAt)
    .findIndex((r) => r.id === run.id)
  return `Run ${order + 1} · ${run.kept ? 'kept' : 'discarded'}`
}
