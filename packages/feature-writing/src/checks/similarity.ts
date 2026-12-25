import type { Ports } from '@libre/contracts'
import type { FinalCheck, OpenItem } from '../db/schema'
import { sentences } from '../doc'
import { openKey } from './prose'

// The similarity check compares the manuscript with the passages of the collected papers. It is a
// local check against this project's papers only, not a plagiarism service like iThenticate, and
// the result says so. A sentence is flagged when, outside quotation marks, it shares a run of
// 8 words with a passage, or when it means nearly the same as one sentence of a passage
// (cosine of the embeddings at least 0.9) and shares at least half of its words with it.

export const SHINGLE_WORDS = 8
export const COSINE_LIMIT = 0.9

/** Removes quoted text: quoting a source word for word, with a citation, is allowed. */
export function withoutQuotes(text: string): string {
  return text.replace(/"[^"]*"|“[^”]*”/g, ' ')
}

export const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

export function shingles(text: string, n = SHINGLE_WORDS): Set<string> {
  const w = words(text)
  const out = new Set<string>()
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '))
  return out
}

/** The first run of `n` words that both texts share, or null. */
export function sharedShingle(a: string, b: string, n = SHINGLE_WORDS): string | null {
  const theirs = shingles(b, n)
  for (const s of shingles(a, n)) if (theirs.has(s)) return s
  return null
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

function wordOverlap(a: string, b: string): number {
  const x = new Set(words(a))
  const y = new Set(words(b))
  if (x.size === 0) return 0
  let shared = 0
  for (const w of x) if (y.has(w)) shared++
  return shared / x.size
}

export interface SimilarityOptions {
  signal?: AbortSignal
  /** Passages to compare each sentence with. */
  hits?: number
  /** Called before each sentence, so a long check shows where it is. */
  onSentence?: (done: number, total: number) => void
  /** What the researcher accepted before: the key of an item, and their reason. */
  accepted?: ReadonlyMap<string, string>
}

/**
 * Checks the manuscript's sentences. `sections` are the sections to check, by title and text; the
 * generated statements are left out by the caller.
 */
export async function similarityCheck(
  ports: Pick<Ports, 'passages' | 'embed' | 'papers'>,
  sections: { title: string; text: string }[],
  opts: SimilarityOptions = {},
): Promise<FinalCheck> {
  const found: OpenItem[] = []
  let accepted = 0
  let checked = 0
  const titles = new Map<string, string>()
  const paperTitle = async (id: string) => {
    if (!titles.has(id)) {
      const p = await ports.papers.getPaper(id as never)
      titles.set(id, p ? `"${p.title.slice(0, 60)}"` : id)
    }
    return titles.get(id) as string
  }

  // Each sentence is a search with a reranker, a few seconds on a laptop, so count them first.
  const todo = sections.flatMap((section) =>
    sentences(section.text)
      .map((sentence) => ({ section, sentence, own: withoutQuotes(sentence) }))
      .filter((t) => words(t.own).length >= SHINGLE_WORDS),
  )
  for (const { section, sentence, own } of todo) {
    opts.signal?.throwIfAborted()
    opts.onSentence?.(checked, todo.length)
    checked++
    const hits = await ports.passages.searchPassages({ text: own, limit: opts.hits ?? 8 })
    let flagged: string | null = null
    for (const h of hits) {
      const shared = sharedShingle(own, h.passage.text)
      if (shared) {
        flagged = `shares "${shared}" with ${await paperTitle(h.passage.paperId)}, page ${h.passage.page}`
        break
      }
    }
    if (!flagged && hits.length > 0) {
      // Compare with each sentence of the closest passages, by meaning.
      const theirs = hits
        .slice(0, 3)
        .flatMap((h) => sentences(h.passage.text).map((s) => ({ s, passage: h.passage })))
        .filter((t) => words(t.s).length >= 5)
      if (theirs.length > 0) {
        const vectors = await ports.embed.embed([own, ...theirs.map((t) => t.s)])
        const mine = vectors[0]
        if (mine) {
          for (const [i, t] of theirs.entries()) {
            const v = vectors[i + 1]
            if (!v || cosine(mine, v) < COSINE_LIMIT || wordOverlap(own, t.s) < 0.5) continue
            flagged = `is a close paraphrase of ${await paperTitle(t.passage.paperId)}, page ${t.passage.page}: "${t.s.slice(0, 120)}"`
            break
          }
        }
      }
    }
    if (!flagged) continue
    const key = openKey('similarity', sentence, flagged)
    if (opts.accepted?.has(key)) accepted++
    else found.push({ key, text: `${section.title}: "${sentence.slice(0, 100)}" ${flagged}` })
  }
  const note =
    'This compares the text only with the papers collected in this project; it is not a plagiarism service such as iThenticate.'
  const open = [...new Map(found.map((o) => [o.key, o])).values()]
  return {
    check: 'similarity',
    ok: open.length === 0,
    detail:
      open.length === 0
        ? `No sentence of ${checked} copies or closely paraphrases a collected paper${accepted > 0 ? `, apart from ${accepted} you accepted` : ''}. ${note}`
        : `${open.length} of ${checked} sentences are too close to a collected paper. Quote them with a citation, rewrite them, or accept one with a reason when the words are common. ${note}`,
    items: [],
    open,
    accepted,
  }
}
