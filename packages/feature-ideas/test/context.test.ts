import type { EvidenceCell, Passage, PassageId } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { evidenceContext } from '../src/jobs/context'

function ports(cells: EvidenceCell[], passages: Passage[]) {
  return {
    signal: new AbortController().signal,
    ports: {
      evidence: { getConfirmedTable: async () => cells },
      papers: { getPaper: async () => null },
      passages: { getPassage: async (id: PassageId) => passages.find((p) => p.id === id) ?? null },
    },
  } as never
}

describe('the evidence table as the gap finder sees it', () => {
  const passage = fixtures.passages[0] as Passage
  const cell: EvidenceCell = {
    paperId: passage.paperId,
    column: 'method',
    value: 'dense retrieval',
    passageId: passage.id,
    confirmed: true,
  }

  it('shows short labels instead of passage ids, and reads them back', async () => {
    const context = await evidenceContext(ports([cell], [passage]))
    expect(context.text).toContain('method: dense retrieval [E1]')
    expect(context.text).not.toContain(passage.id)
    expect(context.resolve('E1')).toBe(passage.id)
    expect(context.resolve('[e1]')).toBe(passage.id)
    expect(context.resolve(passage.id)).toBe(passage.id)
    expect(context.resolve('E9')).toBeUndefined()
    expect(context.label(passage.id)).toBe('E1')
  })

  it('keeps a large table within a budget a free tier accepts', async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      ...passage,
      id: `pas_00000000-0000-4000-8000-${String(i).padStart(12, '0')}` as PassageId,
      text: 'x'.repeat(2000),
    }))
    const cells = many.map((p) => ({ ...cell, passageId: p.id, value: 'v'.repeat(400) }))
    const context = await evidenceContext(ports(cells, many))
    // About 4 characters a token: well under 8,000 tokens with room for the answer.
    expect(context.text.length).toBeLessThan(24_000)
    expect(context.resolve('E80')).toBe(many[79]?.id)
  })

  it('leaves room for the passages, and drops methods before results', async () => {
    // 68 papers with five cells each filled the whole prompt: the gap finder saw no passage at all.
    const paperId = (i: number) =>
      `pap_00000000-0000-4000-8000-${String(i).padStart(12, '0')}` as typeof cell.paperId
    const cells = Array.from({ length: 68 }, (_, i) =>
      (['method', 'dataset', 'metric', 'result', 'conditions'] as const).map((column) => ({
        ...cell,
        paperId: paperId(i),
        column,
        value: `${column} `.repeat(20),
      })),
    ).flat()
    const { text } = await evidenceContext(ports(cells, [{ ...passage, text: 'The passage.' }]))
    expect(text.length).toBeLessThan(24_000)
    expect(text).toContain('The passage.')
    expect(text).toContain('conditions: ')
    expect(text).not.toContain('dataset: ')
  })

  it('shows a passage to its end, and goes on with shorter ones when one does not fit', async () => {
    const id = (n: number) => `pas_00000000-0000-4000-8000-00000000000${n}` as PassageId
    const abstract = `We first validate the signal on a toy system. ${'It leads the change by 8,000 steps. '.repeat(65)}On modular addition the result is a clean negative.`
    const list = [
      { ...passage, id: id(1), text: abstract },
      ...[2, 3, 4, 5, 6, 7, 8].map((n) => ({ ...passage, id: id(n), text: 'w'.repeat(2900) })),
      { ...passage, id: id(9), text: 'A short one.' },
    ]
    const cells = list.map((p) => ({ ...cell, passageId: p.id }))
    const { text } = await evidenceContext(ports(cells, list))
    expect(text).toContain('the result is a clean negative')
    expect(text).toContain('A short one.')
    expect(text.length).toBeLessThan(24_100)
  })
})
