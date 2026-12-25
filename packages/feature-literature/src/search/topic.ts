import type { Citation, Paper } from '@libre/contracts'
import { tokenize } from './ranker'

/** What the papers are ranked for: the topic and the approved searches. */
export interface TopicQuery {
  topic: string
  queries: string[]
}

/** How often the topic itself counts, next to one search. */
const TOPIC_WEIGHT = 3
/** Weight of being cited by other papers of the library, next to the words (0 to 1). */
const CITED_WEIGHT = 0.15
/** Weight of each further source that found the paper. */
const SOURCE_WEIGHT = 0.05

/**
 * How well each paper fits the topic. A rare word says more than a common one: in a library about
 * grokking, "grokking" is in a quarter of the papers and "learning" in most, so a paper with the
 * first is on topic and a paper with the second may be about anything. Papers that others in the
 * library cite rank higher, which is how the founding papers of a field rise.
 */
export function topicScorer(
  library: Pick<Paper, 'title' | 'abstract'>[],
  query: TopicQuery,
): { score(paper: Pick<Paper, 'title' | 'abstract'>): number; keyWord: string | null } {
  const wanted = new Map<string, number>()
  for (const q of query.queries) {
    for (const word of new Set(tokenize(q))) wanted.set(word, (wanted.get(word) ?? 0) + 1)
  }
  for (const word of new Set(tokenize(query.topic))) {
    wanted.set(word, (wanted.get(word) ?? 0) + TOPIC_WEIGHT)
  }
  const inPapers = new Map<string, number>()
  for (const paper of library) {
    for (const word of new Set(tokenize(`${paper.title} ${paper.abstract ?? ''}`))) {
      if (wanted.has(word)) inPapers.set(word, (inPapers.get(word) ?? 0) + 1)
    }
  }
  const weights = new Map<string, number>()
  let total = 0
  for (const [word, count] of wanted) {
    const weight = count * Math.log((library.length + 1) / ((inPapers.get(word) ?? 0) + 1))
    weights.set(word, weight)
    total += weight
  }
  // The word that says most about the topic, among those that some paper uses.
  const keyWord =
    [...weights]
      .filter(([word, weight]) => weight > 0 && (inPapers.get(word) ?? 0) > 1)
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  return {
    keyWord,
    score(paper) {
      if (total === 0) return 0
      const title = new Set(tokenize(paper.title))
      const abstract = new Set(tokenize(paper.abstract ?? ''))
      let score = 0
      for (const [word, weight] of weights) {
        if (title.has(word)) score += 2 * weight
        if (abstract.has(word)) score += weight
      }
      return score / (3 * total)
    },
  }
}

/** Papers by how well they fit the topic, best first, stable on equal scores. */
export function rankByTopic<T extends Paper>(
  papers: T[],
  library: Paper[],
  query: TopicQuery,
  citations: Citation[] = [],
): T[] {
  const { score } = topicScorer(library, query)
  const cited = new Map<string, number>()
  for (const c of citations) cited.set(c.citedPaperId, (cited.get(c.citedPaperId) ?? 0) + 1)
  const words = papers.map((paper) => score(paper))
  const best = Math.max(...words, 0)
  if (best === 0) return [...papers]
  return papers
    .map((paper, index) => ({
      paper,
      index,
      score:
        (words[index] ?? 0) / best +
        // Citations lift a paper of the topic; they never carry one that shares no word with it.
        ((words[index] ?? 0) > 0
          ? CITED_WEIGHT * Math.log1p(cited.get(paper.id) ?? 0) +
            SOURCE_WEIGHT * (paper.sources.length - 1)
          : 0),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.paper)
}

/** Joins two orders of the same papers: a paper that is high in both comes first. */
export function mergeOrders<T extends { id: string }>(first: T[], second: T[]): T[] {
  const place = new Map(second.map((paper, i) => [paper.id, i]))
  const K = 60
  return first
    .map((paper, i) => ({
      paper,
      i,
      score: 1 / (K + i) + 1 / (K + (place.get(paper.id) ?? second.length)),
    }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((entry) => entry.paper)
}
