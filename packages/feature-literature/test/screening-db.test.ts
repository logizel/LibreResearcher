import type { EvidenceCell, PassageId, ScreeningDecision } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import {
  listDecidedPapers,
  listPapersNeedingEvidence,
  listUndecidedPapers,
  savePapers,
  setPaperIncluded,
} from '../src/db/papers'
import {
  listEvidence,
  listScreeningDecisions,
  replaceEvidence,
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

  it('lists included papers without confirmed evidence, optionally only some of them', () => {
    const { project } = setup()
    const [a, b, c, d] = savePapers({ db: project.db }, [
      source('10.1/a', 'A'),
      source('10.1/b', 'B'),
      source('10.1/c', 'C'),
      source('10.1/d', 'D'),
    ])
    setPaperIncluded(project.db, a.id, true)
    setPaperIncluded(project.db, b.id, true)
    setPaperIncluded(project.db, c.id, true)
    setPaperIncluded(project.db, d.id, false)
    const cell = (paperId: typeof a.id, confirmed: boolean): EvidenceCell => ({
      paperId,
      column: 'method',
      value: 'GNN',
      passageId: 'pas_00000000-0000-4000-8000-000000000001' as PassageId,
      confirmed,
    })
    saveEvidence(project.db, [cell(a.id, true), cell(b.id, false)])

    const ids = (papers: { id: string }[]) => papers.map((paper) => paper.id).sort()
    // a has a confirmed cell, d is excluded; b's cell is not confirmed yet.
    expect(ids(listPapersNeedingEvidence(project.db))).toEqual([b.id, c.id].sort())
    expect(ids(listPapersNeedingEvidence(project.db, [a.id, c.id, d.id]))).toEqual([c.id])
    expect(listPapersNeedingEvidence(project.db, [])).toEqual([])
    expect(listPapersNeedingEvidence(project.db, [c.id])[0]).toMatchObject({ pdfStatus: null })
  })

  it('replaces unconfirmed cells of the given papers and keeps confirmed ones', () => {
    const { project } = setup()
    const [a, b] = savePapers({ db: project.db }, [source('10.1/a', 'A'), source('10.1/b', 'B')])
    const passageId = 'pas_00000000-0000-4000-8000-000000000001' as PassageId
    const cell = (
      paperId: typeof a.id,
      column: EvidenceCell['column'],
      confirmed: boolean,
    ): EvidenceCell => ({ paperId, column, value: column, passageId, confirmed })
    saveEvidence(project.db, [
      cell(a.id, 'method', true),
      cell(a.id, 'dataset', false),
      cell(a.id, 'metric', false),
      cell(b.id, 'dataset', false),
    ])

    replaceEvidence(project.db, [a.id], [cell(a.id, 'metric', true), cell(a.id, 'result', true)])

    const rows = listEvidence(project.db).map(
      (e) => `${e.paperId === a.id ? 'a' : 'b'}:${e.column}:${e.confirmed}`,
    )
    // Paper ids are random, so only the order within a paper is fixed.
    expect(rows.sort()).toEqual([
      'a:method:true',
      'a:metric:true',
      'a:result:true',
      'b:dataset:false',
    ])
  })
})
