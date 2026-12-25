import type { Paper } from '@libre/contracts'
import type { FinalCheck } from '../db/schema'

// The DOI check: every cited paper must exist, and its DOI must lead to the same title and year.
// It asks Crossref, which registers most DOIs. A paper with no DOI is looked up by title; an arXiv
// preprint without a DOI passes with a note, because arXiv ids are checked when the paper is found.
// A report or thesis that no index knows passes when the app read its PDF and the title is on page 1.

interface CrossrefWork {
  DOI?: string
  title?: string[]
  published?: { 'date-parts'?: number[][] }
  issued?: { 'date-parts'?: number[][] }
}

export interface DoiCheckOptions {
  fetch?: typeof fetch
  signal?: AbortSignal
  /** The researcher's own e-mail from Settings, sent only if they entered one. */
  mailto?: string
  /** The text of page 1 of the paper's PDF, or null when no PDF was read. */
  firstPage?: (paper: Paper) => Promise<string | null>
  /** Milliseconds between two requests. Crossref asks for at most about 50 a second. */
  gapMs?: number
}

const yearOf = (w: CrossrefWork) =>
  w.published?.['date-parts']?.[0]?.[0] ?? w.issued?.['date-parts']?.[0]?.[0] ?? 0

/** Lower case letters and digits only, so punctuation and markup do not matter. */
export function normalTitle(title: string): string {
  return title
    .replace(/<[^>]+>/g, ' ')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** True when two titles are the same paper: equal, or one contains the other (a subtitle). */
export function titlesMatch(a: string, b: string): boolean {
  const x = normalTitle(a)
  const y = normalTitle(b)
  if (!x || !y) return false
  if (x === y) return true
  const [short, long] = x.length < y.length ? [x, y] : [y, x]
  if (short.length >= 20 && long.startsWith(short)) return true
  // A paper renamed for publication: "… Knowledge-Intensive Task" on arXiv became "…
  // Knowledge-Intensive Question Answering Task". Every word of the shorter title appears in the
  // longer one, in order, with at most three words added.
  const few = short.split(' ')
  const many = long.split(' ')
  if (few.length < 5 || many.length - few.length > 3) return false
  let i = 0
  for (const w of many) if (w === few[i]) i++
  return i === few.length
}

/** Years may differ by one: preprint, online-first and print dates. */
const yearsMatch = (a: number, b: number) => a === 0 || b === 0 || Math.abs(a - b) <= 1

async function getJson<T>(
  url: string,
  opts: DoiCheckOptions,
): Promise<{ status: number; body?: T }> {
  const doFetch = opts.fetch ?? fetch
  const res = await doFetch(url, {
    signal: opts.signal,
    headers: { 'User-Agent': 'LibreResearcher (open-source research app)' },
  })
  if (!res.ok) return { status: res.status }
  return { status: res.status, body: (await res.json()) as T }
}

function withMailto(url: string, mailto?: string): string {
  return mailto ? `${url}${url.includes('?') ? '&' : '?'}mailto=${encodeURIComponent(mailto)}` : url
}

export type PaperVerdict = { ok: true; note?: string } | { ok: false; reason: string }

/** Checks one paper against Crossref. */
export async function checkPaper(paper: Paper, opts: DoiCheckOptions = {}): Promise<PaperVerdict> {
  if (paper.doi) {
    const doi = paper.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    const { status, body } = await getJson<{ message?: CrossrefWork }>(
      withMailto(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, opts.mailto),
      opts,
    )
    if (status === 404) {
      // Some DOIs are registered elsewhere (DataCite for arXiv and Zenodo). Ask doi.org itself.
      const head = await (opts.fetch ?? fetch)(`https://doi.org/api/handles/${encodeURI(doi)}`, {
        signal: opts.signal,
      })
      if (head.ok) return { ok: true, note: 'DOI exists (not registered with Crossref)' }
      return { ok: false, reason: `DOI ${doi} does not exist` }
    }
    if (!body?.message) throw new Error(`Crossref answered ${status}`)
    const work = body.message
    const title = work.title?.[0] ?? ''
    if (!titlesMatch(title, paper.title)) {
      return { ok: false, reason: `DOI ${doi} belongs to another paper: "${title.slice(0, 120)}"` }
    }
    if (!yearsMatch(yearOf(work), paper.year)) {
      return {
        ok: false,
        reason: `DOI ${doi} says ${yearOf(work)}, the reference says ${paper.year}`,
      }
    }
    return { ok: true }
  }

  const params = new URLSearchParams({ 'query.bibliographic': paper.title, rows: '5' })
  const { status, body } = await getJson<{ message?: { items?: CrossrefWork[] } }>(
    withMailto(`https://api.crossref.org/works?${params}`, opts.mailto),
    opts,
  )
  if (!body) throw new Error(`Crossref answered ${status}`)
  const found = (body.message?.items ?? []).find(
    (w) => titlesMatch(w.title?.[0] ?? '', paper.title) && yearsMatch(yearOf(w), paper.year),
  )
  if (found?.DOI) return { ok: true, note: `found with DOI ${found.DOI.toLowerCase()}` }
  if (paper.arxivId) return { ok: true, note: `arXiv ${paper.arxivId}, no DOI` }
  if (paper.pmid) return { ok: true, note: `PubMed ${paper.pmid}, no DOI` }
  const page = await opts.firstPage?.(paper)
  const title = normalTitle(paper.title)
  if (page && title.length >= 20 && normalTitle(page).includes(title)) {
    return { ok: true, note: 'no DOI, but the title is on the first page of its PDF' }
  }
  return { ok: false, reason: 'no DOI, and no paper with this title and year was found' }
}

/** The DOI check over every cited paper. A network error fails the check: it must be re-run. */
export async function doiCheck(papers: Paper[], opts: DoiCheckOptions = {}): Promise<FinalCheck> {
  const items: string[] = []
  const notes: string[] = []
  for (const [i, paper] of papers.entries()) {
    opts.signal?.throwIfAborted()
    if (i > 0 && opts.gapMs) await new Promise((r) => setTimeout(r, opts.gapMs))
    const name = `"${paper.title.slice(0, 80)}" (${paper.year})`
    try {
      const verdict = await checkPaper(paper, opts)
      if (!verdict.ok) items.push(`${name}: ${verdict.reason}`)
      else if (verdict.note) notes.push(`${name}: ${verdict.note}`)
    } catch (e) {
      if (opts.signal?.aborted) throw e
      items.push(`${name}: could not be checked (${(e as Error).message})`)
    }
  }
  const ok = items.length === 0
  return {
    check: 'doi',
    ok,
    detail: ok
      ? `All ${papers.length} cited papers exist and match their DOI, title and year.${notes.length ? ` Notes: ${notes.length}.` : ''}`
      : `${items.length} of ${papers.length} cited papers did not pass.`,
    items: ok ? notes : items,
  }
}
