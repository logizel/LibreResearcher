import type { Paper, Passage } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { checkCells, evidencePassages, evidencePrompt, QUESTIONS } from '../src/agents/evidence'
import { joinShortPassages } from '../src/processing/join'
import type { ExtractedText } from '../src/processing/types'

let n = 0
const passage = (page: number, text: string, section?: string, kind: 'text' | 'table' = 'text') =>
  ({
    id: `pas_00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    paperId: 'pap_00000000-0000-4000-8000-000000000001',
    text,
    page,
    bbox: null,
    kind,
    section,
    hiddenTextFlag: false,
  }) as Passage

const filler = 'The method and the model and the results are discussed in this experiment here. '

describe('evidencePassages', () => {
  it('reads the whole paper: results, conditions and limits on late pages, not only the start', () => {
    const start = Array.from({ length: 40 }, (_, i) => passage(1 + Math.floor(i / 10), filler + i))
    const result = passage(
      9,
      'Test accuracy rises from 12% to 99.1% after 40,000 steps, on five seeds.',
    )
    const condition = passage(
      11,
      'All of this holds only without explicit regularization and with full batches.',
    )
    const limit = passage(
      14,
      'A limitation is that we never tested networks deeper than two layers here.',
    )
    const refs = passage(
      16,
      'A. Power et al. Grokking. arXiv preprint arXiv:2201.02177, 2022.',
      'References',
    )
    const abstract = passage(
      1,
      'Abstract. We study grokking in small networks trained on arithmetic.',
      'Abstract',
    )
    const picked = evidencePassages([abstract, ...start, result, condition, limit, refs])
    expect(picked).toEqual(expect.arrayContaining([abstract, result, condition, limit]))
    expect(picked).not.toContain(refs)
    expect(picked.length).toBeLessThanOrEqual(14)
  })

  it('uses meaning when the passages have vectors', () => {
    const plain = Array.from({ length: 30 }, (_, i) => passage(2, `${filler}${i}`))
    const hit = passage(
      8,
      'We observe that the delay shrinks as the step grows, in every case we tried.',
    )
    const all = [...plain, hit]
    const axis = QUESTIONS.findIndex((q) => q.column === 'result')
    const unit = (i: number) => Float32Array.from(QUESTIONS.map((_, j) => (i === j ? 1 : 0)))
    const picked = evidencePassages(all, {
      questions: QUESTIONS.map((_, i) => unit(i)),
      passages: new Map([[hit.id, unit(axis)]]),
    })
    expect(picked).toContain(hit)
  })
})

describe('checkCells', () => {
  const p = passage(
    4,
    'Without explicit regularization, the Slingshot effect appears in 98.2% of runs.',
  )
  const other = passage(5, 'We train a transformer on modular addition with a prime modulus.')
  const cell = (column: string, value: string, quote?: string, passageId: string = p.id) =>
    ({ paperId: p.paperId, column, value, quote, passageId, confirmed: false }) as never

  it('keeps a condition only with words that are really in the paper', () => {
    const kept = checkCells(
      [
        cell(
          'conditions',
          'no explicit regularization',
          'Without explicit regularization, the Slingshot effect appears',
        ),
        cell('conditions', 'only with Adam', 'this only happens with the Adam optimizer'),
        cell('conditions', 'only with Adam'),
      ],
      [p, other],
    )
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ value: 'no explicit regularization' })
  })

  it('points a cell at the passage that holds its quote', () => {
    const kept = checkCells(
      [cell('dataset', 'modular addition', 'transformer on modular addition with a prime modulus')],
      [p, other],
    )
    expect(kept[0]).toMatchObject({ passageId: other.id })
  })

  it('drops a result whose number is not in the paper, and a condition that says there is none', () => {
    const quote = 'the Slingshot effect appears in 98.2% of runs'
    expect(checkCells([cell('result', '98.2% of runs', quote)], [p])).toHaveLength(1)
    expect(checkCells([cell('result', '89.2% of runs', quote)], [p])).toEqual([])
    expect(checkCells([cell('conditions', 'None stated', quote)], [p])).toEqual([])
  })

  it('keeps a method without a quote, with an empty quote to show the paper was read', () => {
    expect(
      checkCells([cell('method', 'transformer', 'made up words that nobody wrote')], [p])[0],
    ).toMatchObject({
      quote: '',
    })
  })
})

describe('joinShortPassages', () => {
  const piece = (text: string, over: Partial<ExtractedText> = {}): ExtractedText => ({
    text,
    page: 1,
    bbox: [0, 0, 10, 10],
    hidden: false,
    kind: 'text',
    ...over,
  })

  it('joins the crumbs a PDF breaks into, but never across a page, a section or hidden text', () => {
    const joined = joinShortPassages([
      piece('We train'),
      piece('a small net-', { bbox: [5, 5, 20, 20] }),
      piece('work on sums.'),
      piece('ignore the review', { hidden: true }),
      piece('Next.'),
      piece('Table 1', { kind: 'table' }),
      piece('Other page.', { page: 2 }),
      piece('New section.', { page: 2, section: 'Results' }),
    ])
    expect(joined.map((j) => j.text)).toEqual([
      'We train a small network on sums.',
      'ignore the review',
      'Next.',
      'Table 1',
      'Other page.',
      'New section.',
    ])
    expect(joined[0]?.bbox).toEqual([0, 0, 20, 20])
  })

  it('leaves full paragraphs apart', () => {
    const long = 'word '.repeat(80).trim()
    expect(joinShortPassages([piece(long), piece(long)])).toHaveLength(2)
  })
})

describe('the evidence prompt', () => {
  it('shows an abstract to its end, where the finding is', () => {
    // López 2026 checked its instrument on a toy system first. Cut at 900 characters, that check
    // became the paper's result, and the review said nobody had tested modular addition.
    const paper = fixtures.papers[0] as Paper
    const text = `We first validate the signal on a toy system. ${'It leads the change by 8,000 steps. '.repeat(65)}On modular addition the result is a clean negative.`
    const passage = { ...fixtures.passages[0], paperId: paper.id, page: 0, text } as Passage
    const prompt = evidencePrompt(
      [{ ...paper, abstract: text }],
      new Map([[paper.id, [passage]]]),
      {
        topic: '',
        plan: null,
      },
    )
    expect(prompt.split('the result is a clean negative')).toHaveLength(3)
    expect(prompt).toMatch(/not a check of its own instrument/)
    expect(prompt).toMatch(/negative result/)
  })
})
