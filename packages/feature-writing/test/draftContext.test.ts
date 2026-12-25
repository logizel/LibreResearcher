import type { EvidenceCell, JobContext, Passage, Run } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { shortCite } from '../src/cite'
import { draftContext } from '../src/jobs/draftContext'

const [p1, p2] = fixtures.passages as [Passage, Passage]
const paper = fixtures.papers.find((p) => p.id === p1.paperId)

function ctx(): Pick<JobContext, 'ports' | 'signal'> {
  return {
    signal: new AbortController().signal,
    ports: {
      papers: { getPaper: async (id: string) => fixtures.papers.find((p) => p.id === id) ?? null },
    } as unknown as JobContext['ports'],
  }
}

const cell = (passage: Passage, value: string): EvidenceCell => ({
  paperId: passage.paperId,
  column: 'result',
  value,
  passageId: passage.id,
  confirmed: true,
})

describe('draftContext', () => {
  it('labels passages and runs, and maps the labels back to ids', async () => {
    const run = { ...fixtures.runs[0], methodDiff: 'x'.repeat(1000) } as Run
    const c = await draftContext(ctx(), {
      evidence: [cell(p1, 'v'.repeat(500)), cell(p2, 'short')],
      runs: [run],
      passages: [p2, p1],
    })
    expect(c.text).not.toContain(p1.id)
    expect(c.text).not.toContain(run.id)
    expect(c.text).toContain('[R1]')
    expect(c.text).not.toContain('x'.repeat(201))
    expect(c.text).not.toContain('v'.repeat(141))
    if (paper) expect(c.text).toContain(paper.title.slice(0, 20))
    expect(c.passage('P1')).toBe(p1.id)
    expect(c.passage('[p2]')).toBe(p2.id)
    expect(c.passage(p1.id)).toBe(p1.id)
    expect(c.passage('P9')).toBeUndefined()
    expect(c.run('R1')).toBe(run.id)
  })

  it('says which run numbers are results, and which only chose the method', async () => {
    const context = async (metrics: Record<string, number>) =>
      (
        await draftContext(ctx(), {
          evidence: [],
          runs: [{ ...fixtures.runs[0], metrics } as Run],
          passages: [],
        })
      ).text
    expect(await context({ score: 0.9, test_score: 0.7 })).toMatch(
      /start with "test_" .*Report these as the result/,
    )
    expect(await context({ score: 0.9 })).toMatch(/no held-out test/)
  })

  it('shows a comparison as conditions with the tested difference, without its tuning runs', async () => {
    const base = { ...fixtures.runs[0], metrics: { delay: 135 } } as Run
    const adam: Run = {
      ...base,
      condition: 'Adam (lr=0.03)',
      purpose: 'result',
      verdict: 'Compared with SGD (lr=3): the difference of -15 is within the spread.',
    }
    const tuning: Run = {
      ...base,
      id: 'run_99999999-9999-4999-8999-999999999999' as Run['id'],
      condition: 'Adam (lr=0.3)',
      purpose: 'tuning',
    }
    const c = await draftContext(ctx(), { evidence: [], runs: [adam, tuning], passages: [] })
    expect(c.text).toContain('Adam (lr=0.03)')
    expect(c.text).toContain('the difference of -15 is within the spread')
    expect(c.text).not.toContain('Adam (lr=0.3)')
    expect(c.text).not.toContain('kept')
    expect(c.run('R2')).toBeUndefined()
  })

  it('tells the drafter when a mean holds seeds that never got there', async () => {
    const run = {
      ...fixtures.runs[0],
      condition: 'noise 0.05',
      metrics: { grok_step: 7950, max_steps: 10_000 },
      samples: { grok_step: [5900, 10_000], max_steps: [10_000, 10_000] },
    } as Run
    const c = await draftContext(ctx(), { evidence: [], runs: [run], passages: [] })
    expect(c.text).toContain('grok_step stopped at the limit (10000) on 1 of 2 seeds')
  })

  it('shows how our own experiment was set up, once, with its scripts where the method is written', async () => {
    const setup = {
      summary: 'Question: does noise matter?',
      scripts: `### prepare.py\np = 59\n${'#'.repeat(20_000)}`,
    }
    const runs = ['clean', 'noise'].map((condition, n) => ({
      ...fixtures.runs[0],
      id: `run_00000000-0000-4000-8000-00000000000${n}`,
      condition,
      setup,
    })) as Run[]
    const text = async (section: string) =>
      (await draftContext(ctx(), { section, evidence: [], runs, passages: [p1] })).text
    const method = await text('Method')
    expect(method.split('Question: does noise matter?')).toHaveLength(2)
    expect(method).toContain('p = 59')
    expect(method).toMatch(/not from the setup of another paper/)
    // The scripts never push out the passages.
    expect(method.length).toBeLessThan(19_000)
    expect(method).toContain(p1.text.slice(0, 20))
    const intro = await text('Introduction')
    expect(intro).toContain('Question: does noise matter?')
    expect(intro).not.toContain('p = 59')
  })

  it('keeps the prompt within the budget, most relevant passages first', async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      ...p1,
      id: `pas_00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      text: `passage ${i} ${'w'.repeat(1000)}`,
    })) as Passage[]
    const c = await draftContext(ctx(), { evidence: [], runs: [], passages: many })
    expect(c.text.length).toBeLessThan(19_000)
    expect(c.text).toContain('passage 0 ')
    expect(c.text).not.toContain('passage 79 ')
  })

  it('leaves room for the passages when there are many runs', async () => {
    const runs = Array.from({ length: 14 }, (_, n) => ({
      ...fixtures.runs[0],
      id: `run_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      condition: `condition ${n}`,
      metrics: Object.fromEntries(Array.from({ length: 12 }, (_, m) => [`some_metric_${m}`, 0.5])),
      verdict: 'v'.repeat(1_500),
    })) as Run[]
    const c = await draftContext(ctx(), { evidence: [], runs, passages: [p1, p2] })
    expect(c.text).toContain('condition 13')
    expect(c.text).toContain(p1.text.slice(0, 20))
    expect(c.text).toContain(p2.text.slice(0, 20))
  })

  it('leaves room for the passages when the evidence table is long, nearest papers first', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const evidence = Array.from({ length: 90 }, (_, n) =>
      ['method', 'result', 'conditions'].map((column) => ({
        ...cell(p1, `${column} of paper ${n}. ${'v'.repeat(200)}`),
        column,
        paperId: `pap_${id(n)}`,
        passageId: `pas_${id(n)}`,
      })),
    ).flat() as EvidenceCell[]
    // The passages of paper 80 are the most relevant ones for this section.
    const passages = [80, 3, 7].map((n) => ({
      ...p1,
      id: `pas_${id(n)}`,
      paperId: `pap_${id(n)}`,
      text: `passage of paper ${n} ${'w'.repeat(300)}`,
    })) as Passage[]
    const c = await draftContext(ctx(), { evidence, runs: [], passages })
    expect(c.text.length).toBeLessThan(19_000)
    for (const n of [80, 3, 7]) expect(c.text).toContain(`passage of paper ${n} `)
    expect(c.text).toContain('conditions of paper 80.')
    expect(c.text.indexOf('result of paper 80.')).toBeLessThan(c.text.indexOf('result of paper 3.'))
    expect(c.text).not.toContain('paper 89.')
    expect(c.text).toMatch(/\d+ more papers are in the table but not shown/)
    // A label it never showed points nowhere.
    expect(c.passage(`pas_${id(89)}`)).toBeUndefined()
  })

  it('names the paper of each passage, so a finding is not given to the wrong one', async () => {
    const c = await draftContext(ctx(), { evidence: [], runs: [], passages: [p1] })
    if (!paper) throw new Error('no paper')
    expect(c.text).toContain(`[P1] (from ${shortCite(paper)}) ${p1.text.slice(0, 20)}`)
  })

  it('shows a passage to its end, and goes on with shorter ones when one does not fit', async () => {
    const id = (n: number) => `pas_00000000-0000-4000-8000-00000000000${n}` as Passage['id']
    const abstract = `We first validate the signal on a toy system. ${'It leads the change by 8,000 steps. '.repeat(65)}On modular addition the result is a clean negative.`
    const passages = [
      { ...p1, id: id(1), text: abstract },
      ...[2, 3, 4, 5, 6, 7, 8].map((n) => ({ ...p1, id: id(n), text: 'w'.repeat(2900) })),
      { ...p1, id: id(9), text: 'A short one.' },
    ]
    const c = await draftContext(ctx(), { evidence: [], runs: [], passages })
    expect(c.text).toContain('the result is a clean negative')
    expect(c.text).toContain('A short one.')
    expect(c.text.length).toBeLessThan(19_000)
  })

  it('puts the year of a named paper in brackets, so the number check knows it', async () => {
    const c = await draftContext(ctx(), { evidence: [], runs: [], passages: [p1] })
    const out = c.clean('Vaswani 2017 trains it, in 2017 steps. Vaswani et al. 2017 agree.')
    expect(out.restore(out.text)).toBe(
      'Vaswani (2017) trains it, in 2017 steps. Vaswani et al. (2017) agree.',
    )
  })

  it('turns labels the model copied into the text into citations', async () => {
    const c = await draftContext(ctx(), { evidence: [], runs: [], passages: [p1] })
    const name = paper ? shortCite(paper) : ''
    const read = (text: string) => {
      const out = c.clean(text)
      return out.restore(out.text)
    }
    expect(read('Recall rises to 0.48 [P1, R1].')).toBe(`Recall rises to 0.48 (${name}).`)
    expect(read('As shown in P1, it works.')).toBe(`As shown in ${name}, it works.`)
    expect(read('CLG-RAG (P1) works.')).toBe(`CLG-RAG (${name}) works.`)
    expect(read('It works [P7].')).toBe('It works.')
    expect(read('R2 shows a gain.')).toBe('our experiment shows a gain.')
    expect(read('Runs R1 through R8 report recall.')).toBe('Runs our runs report recall.')
    // A model's name is not a label.
    expect(read('CroSearch-R1 and DeepSeek-R1 use RL.')).toBe(
      'CroSearch-R1 and DeepSeek-R1 use RL.',
    )
    expect(c.citedIn('CroSearch-R1 helps [P1] and R2.')).toEqual(['P1', 'R2'])
    // A claim prints its sources at export, so the bracket goes.
    const claim = c.clean('Recall rises to 0.48 [P1, R1].', { claim: true })
    expect(claim.restore(claim.text)).toBe('Recall rises to 0.48.')
  })

  it('keeps the citation years out of the check for made-up numbers', async () => {
    const c = await draftContext(ctx(), { evidence: [], runs: [], passages: [p1] })
    const out = c.clean('It works [P1].')
    expect(out.text).not.toMatch(/\d/)
    expect(out.restore(out.text)).toMatch(/\d{4}\)\.$/)
  })
})
