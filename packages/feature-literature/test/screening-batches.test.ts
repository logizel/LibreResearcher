import type { Paper, PaperId, Passage, PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { screeningBatches, screeningPrompt } from '../src/agents/screening'

const paper = (n: number): Paper => ({
  id: `pap_00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as PaperId,
  title: `Paper ${n}`,
  year: 2024,
  authors: [],
  abstract: 'a'.repeat(5000),
  sources: ['openalex'],
})
const passage = (p: Paper, n: number): Passage => ({
  id: `pas_00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as PassageId,
  paperId: p.id,
  text: 'p'.repeat(5000),
  page: 1,
  bbox: null,
  kind: 'text',
  hiddenTextFlag: false,
})

const scope = { topic: 'Graphs', plan: null }

describe('screeningBatches', () => {
  const papers = Array.from({ length: 200 }, (_, i) => paper(i))
  const passages = new Map(papers.map((p, i) => [p.id, [passage(p, i)]]))

  it('keeps every paper once, in order, and every prompt under the budget', () => {
    const batches = screeningBatches(papers, passages, 24_000)
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.flat().map((p) => p.id)).toEqual(papers.map((p) => p.id))
    for (const batch of batches) {
      expect(screeningPrompt(batch, passages, scope).length).toBeLessThan(26_000)
    }
  })

  it('cuts long texts in the prompt but keeps the passage id', () => {
    const prompt = screeningPrompt([papers[0] as Paper], passages, scope)
    expect(prompt).toContain(passage(papers[0] as Paper, 0).id)
    expect(prompt).not.toContain('p'.repeat(601))
    expect(prompt).not.toContain('a'.repeat(3001))
  })

  it('puts a paper alone in a batch when it is larger than the budget', () => {
    expect(screeningBatches(papers.slice(0, 3), passages, 10)).toHaveLength(3)
  })
})
