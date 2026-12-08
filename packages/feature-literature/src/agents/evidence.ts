import type { Paper, Passage } from '@libre/contracts'
import { paperBlock } from './screening'

/** Passages shown per paper when filling the evidence table. */
export const EVIDENCE_PASSAGES = 12

const USEFUL =
  /method|approach|model|experiment|dataset|data set|benchmark|result|evaluation|accuracy|precision|recall|performance|metric|table/i

/**
 * The passages most likely to name a method, dataset, metric or result: the abstract, then tables
 * and passages about methods or results, then the rest, in reading order within each group.
 */
export function evidencePassages(passages: Passage[], max = EVIDENCE_PASSAGES): Passage[] {
  const rank = (p: Passage) =>
    p.page === 0 ? 0 : p.kind === 'table' || USEFUL.test(`${p.section ?? ''} ${p.text}`) ? 1 : 2
  return passages
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .slice(0, max)
    .map(({ p }) => p)
}

/**
 * The evidence agent's instructions: for each paper, fill method, dataset, metric and result, each
 * cell citing one of the listed passage ids.
 */
export function evidencePrompt(papers: Paper[], passages: Map<string, Passage[]>): string {
  return [
    'You fill the evidence table of a literature review. For each paper below, give what it used',
    'and found: method, dataset, metric and result.',
    '',
    'Rules:',
    '- Every cell cites one passage id of that same paper, copied exactly from its list.',
    '- Use only what the passage says. Never invent a value or a passage id.',
    '- If a column is not in the passages, leave that cell out. Fewer true cells beat more guesses.',
    '- Keep each value short, such as "Grover search on 20 qubits", "Bitcoin block headers",',
    '  "hash rate" or "quadratic speed-up in theory".',
    '',
    'Answer with one JSON object, and nothing else:',
    '{ "evidence": [ { "paperId": "pap_...", "column": "method", "value": "...", "passageId": "pas_..." } ] }',
    '',
    ...papers.map((paper, index) => paperBlock(paper, index, passages, EVIDENCE_PASSAGES)),
  ].join('\n')
}
