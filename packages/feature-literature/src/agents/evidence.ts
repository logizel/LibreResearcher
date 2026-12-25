import type { EvidenceCell, Paper, Passage } from '@libre/contracts'
import { cosine, quoteIsIn } from '@libre/core'
import { type ReviewScope, scopeLines } from './scope'
import { paperBlock } from './screening'

/** Passages shown per paper when filling the evidence table. */
export const EVIDENCE_PASSAGES = 14
/**
 * Nearly every passage fits whole. A condition is often in the second half of a paragraph, and an
 * abstract states its finding last: 82 of the 90 abstracts of the grokking review were longer than
 * the 900 characters shown before.
 */
export const EVIDENCE_PASSAGE_CHARS = 3_000
/** Shorter passages are headings, page numbers and broken formulas. */
const MIN_CHARS = 50

/**
 * What the reader looks for in a paper, wherever it stands. Each question gets its own best
 * passages, so the result on page 9 is shown next to the method on page 2.
 */
export const QUESTIONS: {
  column: EvidenceCell['column'] | 'limits'
  text: string
  hint: RegExp
}[] = [
  {
    column: 'result',
    text: 'The main result of the paper: what was found, how large the effect is, with the measured numbers.',
    hint: /\b(we (find|show|observe|found|demonstrate|prove)|results? (show|indicate|suggest)|achieves?|outperforms?|reach(es)?|increases?|decreases?|improves?)\b/i,
  },
  {
    column: 'conditions',
    text: 'The conditions and assumptions under which the result holds: with or without something, only when, in the absence of, provided that.',
    hint: /\b(without|absence|only (if|when|with|for|under)|unless|provided that|assum\w+|requires?|in the presence|regardless|necessary|sufficient|under (the|which|vanilla|standard))\b/i,
  },
  {
    column: 'method',
    text: 'The method, model or algorithm the paper uses, and how it was trained or run.',
    hint: /\b(we (propose|introduce|train|use|develop)|architecture|algorithm|optimi[sz]er|learning rate|model)\b/i,
  },
  {
    column: 'dataset',
    text: 'The data, task or benchmark the paper was tested on.',
    hint: /\b(datasets?|data set|benchmarks?|corpus|training set|test set|tasks?|samples?|participants?)\b/i,
  },
  {
    column: 'limits',
    text: 'The limitations of the study, when the method fails, and what is left for future work.',
    hint: /\b(limitations?|fails?|does not hold|future work|remains? (open|unclear)|we (did|do) not|cannot)\b/i,
  },
]

const REFERENCES = /^\W*(\d+\.?\s*)?(references|bibliography|works cited)\b/i
/** The reference list by its look, for a reader that finds no headings. */
const looksLikeReferences = (text: string) =>
  (
    text.match(
      /arXiv preprint|arXiv:\d|\bpp\.\s*\d|\bdoi\b|In Proceedings|et al\.,? \(?(19|20)\d\d/gi,
    ) ?? []
  ).length >= 3 || /arXiv preprint arXiv/i.test(text)

export interface PassageVectors {
  /** One vector per entry of `QUESTIONS`. */
  questions: ArrayLike<number>[]
  passages: Map<string, ArrayLike<number>>
}

/**
 * The passages to read for the evidence table, from the whole paper: the abstract, then the best
 * ones for each question in turn. Meaning (vectors) counts most; words such as "without" and
 * numbers in a result help. They come back in reading order.
 */
export function evidencePassages(
  passages: Passage[],
  vectors?: PassageVectors,
  max = EVIDENCE_PASSAGES,
): Passage[] {
  const body: { p: Passage; i: number }[] = []
  let inReferences = false
  for (const [i, p] of passages.entries()) {
    // A heading ends the reference list, such as the appendix after it.
    if (p.section !== undefined) inReferences = REFERENCES.test(p.section)
    else if (p.text.length < 40 && REFERENCES.test(p.text)) inReferences = true
    if (inReferences || looksLikeReferences(p.text)) continue
    body.push({ p, i })
  }
  const isAbstract = (p: Passage) =>
    p.page === 0 || /^\W*abstract/i.test(p.section ?? '') || /^\W*abstract\b/i.test(p.text)
  const picked = new Map<string, number>()
  const abstract = body.filter(({ p }) => isAbstract(p) && p.text.length >= MIN_CHARS).slice(0, 2)
  for (const { p, i } of abstract) picked.set(p.id, i)

  const useful = body.filter(({ p }) => p.text.length >= MIN_CHARS && !picked.has(p.id))
  const pool = useful.length > 0 ? useful : body
  const rankings = QUESTIONS.map((q, qi) => {
    const question = vectors?.questions[qi]
    return pool
      .map(({ p, i }) => {
        const vector = vectors?.passages.get(p.id)
        const meaning = question && vector ? cosine(question, vector) : 0
        const words = q.hint.test(p.text) ? 0.15 : 0
        const numbers =
          q.column === 'result' && /\d+(\.\d+)?\s*(%|x\b|×|±)|\d\.\d|\d,\d{3}/.test(p.text)
            ? 0.15
            : 0
        const table = p.kind === 'table' && q.column === 'result' ? 0.1 : 0
        const heading =
          (q.column === 'limits' && /limit|discussion|conclu/i.test(p.section ?? '')) ||
          (q.column === 'result' && /result|experiment|conclu/i.test(p.section ?? ''))
            ? 0.1
            : 0
        return { p, i, score: meaning + words + numbers + table + heading }
      })
      .sort((a, b) => b.score - a.score || a.i - b.i)
  })
  // One passage per question in turn, so no question uses up the room.
  for (let round = 0; picked.size < max && round < pool.length; round++) {
    for (const ranking of rankings) {
      if (picked.size >= max) break
      const next = ranking.find(({ p }) => !picked.has(p.id))
      if (next) picked.set(next.p.id, next.i)
    }
  }
  return [...picked.values()].sort((a, b) => a - b).map((i) => passages[i] as Passage)
}

const NOTHING = /^\W*(none|n\/?a|not (stated|given|reported|specified|mentioned)|no conditions?)\b/i
const numbersIn = (text: string) => text.replaceAll(',', '').match(/\d+(?:\.\d+)?/g) ?? []

/**
 * Checks what the model wrote against the passages it was shown. A condition or a result stands
 * only with words that are really in the paper, and a result only with numbers that are. A quote
 * found in another passage moves the cell there. A method, dataset or metric may stand without one.
 */
export function checkCells(cells: EvidenceCell[], shown: Passage[]): EvidenceCell[] {
  return cells.flatMap((cell): EvidenceCell[] => {
    if (NOTHING.test(cell.value)) return []
    const own = shown.filter((p) => p.paperId === cell.paperId)
    const quote = cell.quote?.trim() ?? ''
    const cited = own.find((p) => p.id === cell.passageId)
    const holder =
      quote === ''
        ? undefined
        : [...(cited ? [cited] : []), ...own].find((p) => quoteIsIn(quote, p.text))
    if (cell.column === 'result' || cell.column === 'conditions') {
      if (!holder) return []
      const there = new Set(numbersIn(holder.text))
      if (cell.column === 'result' && numbersIn(cell.value).some((x) => !there.has(x))) return []
    }
    if (holder) return [{ ...cell, passageId: holder.id, quote }]
    return cited ? [{ ...cell, quote: '' }] : []
  })
}

/**
 * The evidence agent's instructions: for each paper, fill method, dataset, metric, result and the
 * conditions of the result, each cell citing one of the listed passage ids with its exact words.
 */
export function evidencePrompt(
  papers: Paper[],
  passages: Map<string, Passage[]>,
  scope: ReviewScope,
): string {
  return [
    'You fill the evidence table of a literature review. For each paper below, give what it used',
    'and found: method, dataset, metric, result and conditions.',
    '',
    ...scopeLines(scope),
    'Rules:',
    '- Every cell cites one passage id of that same paper, copied exactly from its list, and quotes',
    '  the words of that passage it rests on, copied exactly: 5 to 30 words in a row.',
    '- Use only what the passage says. Never invent a value, a quote or a passage id.',
    '- If a column is not in the passages, leave that cell out. Fewer true cells beat more guesses.',
    '- result: one full finding, with its number when the paper gives one, such as "test accuracy',
    '  rises to 99% about 1,000 steps after training accuracy". When a paper has several results,',
    '  give the one that matters most to the review: the answer to the question the paper asks, also',
    '  when it is a negative result ("no signal was found"), and not a check of its own instrument or',
    '  a toy example it ran first. That answer often stands at the end of the abstract.',
    '- conditions: what that result depends on, in the words of the paper: what was present, what was',
    '  absent, what was assumed. "without explicit regularization", "only for full-batch training",',
    '  "assuming a prime modulus". These decide whether two papers agree, so never leave out a',
    '  "without", an "only" or an "except" that the paper states.',
    '- Keep the other values short, such as "Grover search on 20 qubits" or "Bitcoin block headers".',
    '',
    'Answer with one JSON object, and nothing else:',
    '{',
    '  "evidence": [',
    '    { "paperId": "pap_...", "column": "result", "value": "...", "passageId": "pas_...", "quote": "exact words" }',
    '  ]',
    '}',
    '',
    ...papers.map((paper, index) =>
      paperBlock(paper, index, passages, EVIDENCE_PASSAGES, EVIDENCE_PASSAGE_CHARS),
    ),
  ].join('\n')
}
