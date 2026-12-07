import type { Paper, PaperId, Passage, PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import {
  EvidenceAnswerSchema,
  evidencePassages,
  evidencePrompt,
  toEvidenceCells,
} from '../src/agents/evidence'

const paper: Paper = {
  id: 'pap_00000000-0000-4000-8000-000000000001' as PaperId,
  title: 'Faster decoding',
  year: 2024,
  authors: [],
  abstract: 'a'.repeat(5000),
  sources: ['openalex'],
}

const pid = (n: number) => `pas_00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as PassageId

const passage = (n: number, over: Partial<Passage> = {}): Passage => ({
  id: pid(n),
  paperId: paper.id,
  text: `Passage ${n}`,
  page: 1,
  bbox: null,
  kind: 'text',
  hiddenTextFlag: false,
  ...over,
})

describe('evidencePassages', () => {
  it('never shows hidden text', () => {
    const shown = evidencePassages([passage(1), passage(2, { hiddenTextFlag: true })])
    expect(shown.map((p) => p.id)).toEqual([pid(1)])
  })

  it('prefers tables, method and result sections and numbers, then keeps reading order', () => {
    const passages = [
      passage(1, { section: 'Related work', text: 'Older work did other things.' }),
      passage(2, { section: 'Results', text: 'We reach 2.5x speed-up.' }),
      passage(3, { kind: 'table', text: 'Model | Speed' }),
      passage(4, { section: 'Acknowledgements', text: 'We thank our funders.' }),
      passage(5, { section: 'Method', text: 'A small draft model proposes tokens.' }),
    ]
    // Room for the three useful passages (223 characters), not for a fourth.
    const shown = evidencePassages(passages, 230)
    expect(shown.map((p) => p.id)).toEqual([pid(2), pid(3), pid(5)])
  })

  it('stays under the budget, but always shows at least one passage', () => {
    const many = Array.from({ length: 200 }, (_, i) => passage(i, { text: 'p'.repeat(5000) }))
    const shown = evidencePassages(many, 5000)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.length).toBeLessThan(10)
    expect(evidencePassages([passage(1, { text: 'p'.repeat(5000) })], 10)).toHaveLength(1)
  })
})

describe('evidencePrompt', () => {
  it('lists the passage ids, cuts long texts, and says the abstract is not a source', () => {
    const prompt = evidencePrompt(paper, [
      passage(1, { text: 'p'.repeat(5000), section: 'Method' }),
    ])
    expect(prompt).toContain(`[${pid(1)}] (Method) `)
    expect(prompt).not.toContain('p'.repeat(701))
    expect(prompt).not.toContain('a'.repeat(1501))
    expect(prompt).toMatch(/Never use the abstract as\s+the source of a cell/)
    expect(prompt).toContain('Faster decoding')
  })

  it('says when a paper has no passages', () => {
    expect(evidencePrompt({ ...paper, abstract: undefined }, [])).toContain('passages:\n(none)')
  })
})

describe('toEvidenceCells', () => {
  const shown = new Set([pid(1), pid(2)])

  it('keeps cells with a known column, a value and a shown passage id', () => {
    const answer = EvidenceAnswerSchema.parse({
      evidence: [
        { column: ' Method ', value: 'Draft model', passageId: pid(1) },
        { column: 'result', value: 2.5, passageId: ` ${pid(2)} ` },
        { column: 'dataset', value: 'Invented', passageId: pid(99) },
        { column: 'novelty', value: 'High', passageId: pid(1) },
        { column: 'metric', value: '   ', passageId: pid(1) },
        { column: 'metric', value: 'speed-up', passageId: 'not an id' },
      ],
    })
    expect(toEvidenceCells(answer, paper, shown)).toEqual([
      {
        paperId: paper.id,
        column: 'method',
        value: 'Draft model',
        passageId: pid(1),
        confirmed: false,
      },
      { paperId: paper.id, column: 'result', value: '2.5', passageId: pid(2), confirmed: false },
    ])
  })

  it('keeps the first cell of a column and cuts a long value', () => {
    const cells = toEvidenceCells(
      {
        evidence: [
          { column: 'method', value: 'm'.repeat(500), passageId: pid(1) },
          { column: 'method', value: 'Second', passageId: pid(2) },
        ],
      },
      paper,
      shown,
    )
    expect(cells).toHaveLength(1)
    expect(cells[0]?.value.length).toBeLessThanOrEqual(201)
  })

  it('accepts an answer without evidence', () => {
    expect(toEvidenceCells(EvidenceAnswerSchema.parse({}), paper, shown)).toEqual([])
  })
})
