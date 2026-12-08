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
})
