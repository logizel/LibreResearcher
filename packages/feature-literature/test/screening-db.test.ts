import type { EvidenceCell, PassageId, ScreeningDecision } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import {
  listDecidedPapers,
  listUndecidedPapers,
  savePapers,
  setPaperIncluded,
} from '../src/db/papers'
import {
  listEvidence,
  listScreeningDecisions,
  saveEvidence,
  saveScreeningDecisions,
} from '../src/db/screening'
import { setup } from './setup'

const source = (doi: string, title: string) => ({
  doi,
  title,
  year: 2024,
  authors: [],
  sources: ['crossref' as const],
})

describe('screening stores', () => {
  it('lists undecided and decided papers separately', () => {
    const { project } = setup()
    const [a, b] = savePapers({ db: project.db }, [source('10.1/a', 'A'), source('10.1/b', 'B')])
    setPaperIncluded(project.db, a.id, true)

    expect(listUndecidedPapers(project.db).map((paper) => paper.id)).toEqual([b.id])
    expect(listDecidedPapers(project.db)).toEqual([
      { paper: expect.objectContaining({ id: a.id }), included: true },
    ])
  })

  it('keeps one row per paper and reviewer, and one evidence cell per column', () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [source('10.1/a', 'A')])
    const agent: ScreeningDecision = {
      paperId: paper.id,
      decision: 'include',
      reason: 'On topic',
      by: 'agent',
    }
    const researcher: ScreeningDecision = { ...agent, by: 'researcher' }
    saveScreeningDecisions(project.db, [agent, researcher])
    expect(listScreeningDecisions(project.db)).toHaveLength(2)
    expect(listScreeningDecisions(project.db, 'agent')).toEqual([agent])

    const method: EvidenceCell = {
      paperId: paper.id,
      column: 'method',
      value: 'GNN',
      passageId: 'pas_00000000-0000-4000-8000-000000000001' as PassageId,
      confirmed: true,
    }
    const dataset: EvidenceCell = { ...method, column: 'dataset', value: 'Cora', confirmed: false }
    saveEvidence(project.db, [method, dataset])
    expect(listEvidence(project.db, true)).toEqual([method])
    expect(listEvidence(project.db)).toHaveLength(2)

    saveEvidence(project.db, [{ ...method, value: 'Transformer' }])
    expect(listEvidence(project.db, true)).toEqual([{ ...method, value: 'Transformer' }])
  })
})
