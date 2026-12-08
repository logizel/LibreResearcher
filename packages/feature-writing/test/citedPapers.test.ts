import type { Paper, PaperId, Passage, PassageId, Ports } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { citedPapers, type ManuscriptSectionData } from '../src/db/manuscript'

const base = fixtures.papers[0] as Paper
const title = 'Augmenting Passage Representations with Query Generation for Dense Retrieval'
const noDoi = { ...base, id: 'pap_a' as PaperId, doi: undefined, title }
const withDoi = { ...base, id: 'pap_b' as PaperId, doi: '10.1145/3539618.3591952', title }
const other = {
  ...base,
  id: 'pap_c' as PaperId,
  title: 'A Different Paper Entirely About Something',
}
const passage = (id: string, paperId: PaperId) =>
  ({ ...fixtures.passages[0], id, paperId }) as Passage

describe('citedPapers', () => {
  it('lists a work found twice once, by the record with a DOI', async () => {
    const papers = [noDoi, withDoi, other]
    const passages = [
      passage('pas_1', noDoi.id),
      passage('pas_2', withDoi.id),
      passage('pas_3', other.id),
    ]
    const ports = {
      passages: { getPassage: async (id: PassageId) => passages.find((p) => p.id === id) ?? null },
      papers: { getPaper: async (id: PaperId) => papers.find((p) => p.id === id) ?? null },
    } as unknown as Ports
    const sections = [
      { claims: [{ passageIds: ['pas_1', 'pas_3', 'pas_2'] }] },
    ] as unknown as ManuscriptSectionData[]

    const out = await citedPapers(ports, sections)
    expect(out.papers.map((p) => p.id)).toEqual(['pap_b', 'pap_c'])
    expect(out.paperOfPassage.get('pas_1' as PassageId)).toBe('pap_b')
    expect(out.paperOfPassage.get('pas_2' as PassageId)).toBe('pap_b')
  })
})
