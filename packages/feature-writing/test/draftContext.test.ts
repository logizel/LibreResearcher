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
