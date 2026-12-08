import {
  type EvidenceCell,
  type Paper,
  type Passage,
  type PassageId,
  PassageIdSchema,
} from '@libre/contracts'
import { z } from 'zod'

/** The columns of the evidence table, in the order the prompt names them. */
export const EVIDENCE_COLUMNS = ['method', 'dataset', 'metric', 'result'] as const

/** Longer passages are cut in the prompt; the passage id stays, so it can still be cited. */
const MAX_PASSAGE_CHARS = 700
const MAX_ABSTRACT_CHARS = 1500
/** About 5000 tokens of passages per model call, which fits small models and free tiers. */
export const EVIDENCE_PROMPT_CHARS = 20_000
/** A cell holds a short phrase, such as "GNN" or "0.91 accuracy", never a whole passage. */
const MAX_VALUE_CHARS = 200

/** Section names where methods, data and results are usually written. */
const USEFUL_SECTION =
  /method|approach|model|experiment|evaluation|result|dataset|data|benchmark|setup|implementation|ablation|analysis/i
/** Sections that sum up the whole paper. */
const SUMMARY_SECTION = /abstract|introduction|conclusion|summary|discussion/i
/** A number that reads like a measurement: 0.91, 85%, 3.2x. */
const MEASUREMENT = /\d+(\.\d+)?\s*(%|x\b|×)|\d+\.\d+/

/** How likely a passage holds a method, dataset, metric or result. Higher is better. */
function usefulness(passage: Passage): number {
  let score = 0
  if (passage.kind === 'table') score += 3
  if (passage.section && USEFUL_SECTION.test(passage.section)) score += 2
  if (passage.section && SUMMARY_SECTION.test(passage.section)) score += 1
  if (MEASUREMENT.test(passage.text)) score += 1
  return score
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
const line = (passage: Passage) =>
  `[${passage.id}]${passage.section ? ` (${passage.section})` : ''} ${cut(passage.text, MAX_PASSAGE_CHARS)}`

/**
 * The passages of one paper to show the model: visible ones only, the most useful first, as many as
 * fit in `maxChars`, then put back in reading order. Hidden text never reaches the model.
 */
export function evidencePassages(passages: Passage[], maxChars = EVIDENCE_PROMPT_CHARS): Passage[] {
  const visible = passages.filter((passage) => !passage.hiddenTextFlag)
  const order = new Map(visible.map((passage, index) => [passage.id, index]))
  const ranked = [...visible].sort(
    (a, b) => usefulness(b) - usefulness(a) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  )
  const chosen: Passage[] = []
  let size = 0
  for (const passage of ranked) {
    const length = line(passage).length + 1
    if (chosen.length > 0 && size + length > maxChars) continue
    chosen.push(passage)
    size += length
  }
  return chosen.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/**
 * The extraction instructions for one paper. Each cell must cite one of the listed passage ids;
 * the abstract is context only, as it is not a passage.
 */
export function evidencePrompt(paper: Paper, passages: Passage[]): string {
  return [
    'You fill one row of an evidence table for a literature review, from one paper.',
    'The columns are: method (what the paper proposes or uses), dataset (the data it is tested',
    'on), metric (how it is measured) and result (the main number or finding).',
    'Every cell must cite exactly one passage id from the list below, copied exactly, and the',
    'passage must say what the cell says. Never invent a passage id. Never use the abstract as',
    'the source of a cell. If the passages do not say a column, leave that cell out.',
    'Keep each value short, such as "GNN", "Cora", "accuracy" or "0.91 accuracy on Cora".',
    '',
    'Answer with one JSON object, and nothing else:',
    '{ "evidence": [ { "column": "method", "value": "...", "passageId": "pas_..." } ] }',
    '',
    `title: ${paper.title}`,
    `year: ${paper.year}`,
    `abstract: ${paper.abstract ? cut(paper.abstract, MAX_ABSTRACT_CHARS) : '(none)'}`,
    'passages:',
    ...(passages.length > 0 ? passages.map(line) : ['(none)']),
  ].join('\n')
}

/**
 * What the model may answer. Looser than `EvidenceCellSchema`: small models write "Method", give a
 * number as the value, or add fields. `toEvidenceCells` turns it into the strict shape.
 */
export const EvidenceAnswerSchema = z.object({
  evidence: z
    .array(
      z.object({
        column: z.string(),
        value: z.union([z.string(), z.number()]),
        passageId: z.string(),
      }),
    )
    .optional(),
})
export type EvidenceAnswer = z.infer<typeof EvidenceAnswerSchema>

/**
 * The cells of one paper that make sense: a known column, a non-empty value, and a passage id the
 * model was shown for this paper. The first cell of a column wins, as the table holds one per
 * column. Cells are unconfirmed until the researcher approves them.
 */
export function toEvidenceCells(
  answer: EvidenceAnswer,
  paper: Pick<Paper, 'id'>,
  shown: ReadonlySet<PassageId>,
): EvidenceCell[] {
  const cells: EvidenceCell[] = []
  const filled = new Set<string>()
  for (const cell of answer.evidence ?? []) {
    const column = cell.column.trim().toLowerCase()
    const passageId = PassageIdSchema.safeParse(cell.passageId.trim())
    const value = String(cell.value).trim()
    if (!(EVIDENCE_COLUMNS as readonly string[]).includes(column) || filled.has(column)) continue
    if (!passageId.success || !shown.has(passageId.data) || !value) continue
    filled.add(column)
    cells.push({
      paperId: paper.id,
      column: column as EvidenceCell['column'],
      value: cut(value, MAX_VALUE_CHARS),
      passageId: passageId.data,
      confirmed: false,
    })
  }
  return cells
}
