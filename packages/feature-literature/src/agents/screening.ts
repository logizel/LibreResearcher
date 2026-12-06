import type { Paper, Passage } from '@libre/contracts'

const MAX_PASSAGES = 8

/**
 * The screening agent's instructions. Every paper comes with its visible passages, so the model can
 * point each evidence cell at a real passage id.
 */
export function screeningPrompt(ranked: Paper[], passages: Map<string, Passage[]>): string {
  const blocks = ranked.map((paper, index) => {
    const listed = (passages.get(paper.id) ?? []).slice(0, MAX_PASSAGES)
    return [
      `Paper ${index + 1}`,
      `id: ${paper.id}`,
      `title: ${paper.title}`,
      `year: ${paper.year}`,
      `venue: ${paper.venue ?? 'unknown'}`,
      `abstract: ${paper.abstract ?? '(none)'}`,
      'passages:',
      ...(listed.length > 0
        ? listed.map((passage) => `[${passage.id}] ${passage.text}`)
        : ['(none)']),
    ].join('\n')
  })

  return [
    'You screen papers for a literature review. Decide include or exclude for every paper.',
    'Include a paper when it answers one of the review questions; exclude it when it does not.',
    'Give a one-sentence reason for each decision.',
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
