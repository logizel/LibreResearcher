import type { Paper } from '@libre/contracts'

export interface LabeledPaper {
  paper: Paper
  included: boolean
}

const STOP_WORDS = new Set([
  'and',
  'are',
  'but',
  'for',
  'from',
  'has',
  'have',
  'into',
  'its',
  'not',
  'our',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'with',
])

/** The words a paper is scored on: lowercased, no stop words, no one-letter tokens. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (token) => token.length > 1 && !STOP_WORDS.has(token),
  )
}

function paperText(paper: Paper): string {
  return `${paper.title} ${paper.abstract ?? ''}`
}

/**
 * Learn a Naive Bayes score from the researcher's earlier include and exclude choices. A paper
 * that uses the same words as included papers scores higher. With no labels every score is 0, so
 * the caller keeps its existing order.
 */
export function trainRanker(labeled: LabeledPaper[]): (paper: Paper) => number {
  const positive = new Map<string, number>()
  const negative = new Map<string, number>()
  const vocabulary = new Set<string>()
  let positiveTotal = 0
  let negativeTotal = 0
  let positivePapers = 0

  for (const { paper, included } of labeled) {
    if (included) positivePapers++
    const tokens = new Set(tokenize(paperText(paper)))
    for (const token of tokens) {
      vocabulary.add(token)
      const counts = included ? positive : negative
      counts.set(token, (counts.get(token) ?? 0) + 1)
      if (included) positiveTotal++
      else negativeTotal++
    }
  }

  const alpha = 1
  const vocabularySize = Math.max(vocabulary.size, 1)
  const negativePapers = labeled.length - positivePapers
  const prior = Math.log((positivePapers + 1) / (negativePapers + 1))

  return (paper) => {
    let score = prior
    for (const token of new Set(tokenize(paperText(paper)))) {
      const p = (positive.get(token) ?? 0) + alpha
      const n = (negative.get(token) ?? 0) + alpha
      score +=
        Math.log(p / (positiveTotal + alpha * vocabularySize)) -
        Math.log(n / (negativeTotal + alpha * vocabularySize))
    }
    return score
  }
}

/** Rank papers with a model trained on the researcher's decisions, stable on equal scores. */
export function rankPapers(papers: Paper[], labeled: LabeledPaper[]): Paper[] {
  if (labeled.length === 0) return [...papers]
  const score = trainRanker(labeled)
  return papers
    .map((paper, index) => ({ paper, index, score: score(paper) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.paper)
}
