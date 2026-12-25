import type { Paper, Passage } from '@libre/contracts'
import { type ReviewScope, scopeLines } from './scope'

const MAX_PASSAGES = 8
/** Longer passages and abstracts are cut in the prompt; the passage id stays, so it can be cited. */
const MAX_PASSAGE_CHARS = 600
/** Nearly every abstract fits whole: its finding stands at the end. */
const MAX_ABSTRACT_CHARS = 3_000
/** About 6000 tokens of papers per model call, which fits small models and free tiers. */
export const SCREENING_BATCH_CHARS = 24_000

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

export function paperBlock(
  paper: Paper,
  index: number,
  passages: Map<string, Passage[]>,
  maxPassages = MAX_PASSAGES,
  maxChars = MAX_PASSAGE_CHARS,
): string {
  const listed = (passages.get(paper.id) ?? []).slice(0, maxPassages)
  return [
    `Paper ${index + 1}`,
    `id: ${paper.id}`,
    `title: ${paper.title}`,
    `year: ${paper.year}`,
    `venue: ${paper.venue ?? 'unknown'}`,
    `abstract: ${paper.abstract ? cut(paper.abstract, MAX_ABSTRACT_CHARS) : '(none)'}`,
    'passages:',
    ...(listed.length > 0
      ? listed.map((passage) => `[${passage.id}] ${cut(passage.text, maxChars)}`)
      : ['(none)']),
  ].join('\n')
}

/**
 * Splits the papers into groups whose prompt text stays under `maxChars`, keeping their order. A
 * group always has at least one paper.
 */
export function screeningBatches(
  ranked: Paper[],
  passages: Map<string, Passage[]>,
  maxChars = SCREENING_BATCH_CHARS,
  maxPassages = MAX_PASSAGES,
  maxPassageChars = MAX_PASSAGE_CHARS,
): Paper[][] {
  const batches: Paper[][] = []
  let batch: Paper[] = []
  let size = 0
  for (const paper of ranked) {
    const length = paperBlock(paper, batch.length, passages, maxPassages, maxPassageChars).length
    if (batch.length > 0 && size + length > maxChars) {
      batches.push(batch)
      batch = []
      size = 0
    }
    batch.push(paper)
    size += length
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}

/** The rule for including a paper, which depends on what the researcher has approved so far. */
function decisionRule(scope: ReviewScope): string[] {
  if (scope.plan) {
    return [
      'Include a paper only when it helps answer one of the review questions above and meets the',
      'inclusion criteria. Exclude it when it meets an exclusion criterion, or when it only shares a',
      'word or a field with the topic.',
    ]
  }
  if (scope.topic) {
    return [
      'Include a paper only when it is about the topic above. Exclude it when it only shares a word',
      'or a field with the topic.',
    ]
  }
  return ['Include a paper when it fits the other papers in the list; exclude it when it does not.']
}

/**
 * The screening agent's instructions. Every paper comes with its visible passages, so the model can
 * point each evidence cell at a real passage id.
 */
export function screeningPrompt(
  ranked: Paper[],
  passages: Map<string, Passage[]>,
  scope: ReviewScope,
): string {
  const blocks = ranked.map((paper, index) => paperBlock(paper, index, passages))

  return [
    'You screen papers for a literature review. Decide include or exclude for every paper.',
    '',
    ...scopeLines(scope),
    ...decisionRule(scope),
    'Give a one-sentence reason for each decision that names the question or criterion it rests on.',
    '',
    'For each included paper, fill the evidence table with what it used and found:',
    'method, dataset, metric and result. Every cell must cite one passage id from that paper,',
    'copied exactly from the list above. Never invent a passage id. If a column is not in the',
    'passages, leave that cell out. Keep each value short, such as "GNN" or "0.91 accuracy".',
    '',
    'Answer with one JSON object, and nothing else:',
    '{',
    '  "decisions": [',
    '    { "paperId": "pap_...", "decision": "include", "reason": "...", "by": "agent" }',
    '  ],',
    '  "evidence": [',
    '    { "paperId": "pap_...", "column": "method", "value": "...", "passageId": "pas_...", "confirmed": false }',
    '  ]',
    '}',
    '',
    ...blocks,
  ].join('\n')
}
