import fs from 'node:fs'
import path from 'node:path'
import type { PassageId } from '@libre/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { savePapers, setPaperIncluded } from '../src/db/papers'
import { replacePassages } from '../src/db/passages'
import { lit_Papers } from '../src/db/schema'
import { saveEvidence, saveScreeningDecisions } from '../src/db/screening'
import type { EvidenceTable, PaperListAnswer, PdfAnswer } from '../src/types'
import { setup } from './setup'

const embedder = {
  dimensions: 384,
  embed: async (texts: string[]) => texts.map(() => new Float32Array(384)),
}

const source = (doi: string, title: string) => ({
  doi,
  title,
  year: 2024,
  authors: ['Ada Lovelace'],
  sources: ['openalex' as const],
})

const passageId = 'pas_00000000-0000-4000-8000-000000000001' as PassageId

describe('literature screen queries', () => {
  it('lists papers with both screening sides and the search log', async () => {
    const { project, queries } = setup()
    const [a, b] = savePapers({ db: project.db }, [source('10.1/a', 'A'), source('10.1/b', 'B')])
    setPaperIncluded(project.db, a.id, true)
    saveScreeningDecisions(project.db, [
      { paperId: a.id, decision: 'include', reason: 'On topic', by: 'agent' },
      { paperId: b.id, decision: 'exclude', reason: 'Off topic', by: 'agent' },
      { paperId: a.id, decision: 'include', reason: 'Mine', by: 'researcher' },
    ])

    const answer = (await queries.call('literature', 'papers.list', {})) as PaperListAnswer

    expect(answer.papers.map((row) => row.paper.id)).toEqual([a.id, b.id])
    expect(answer.papers[0]).toMatchObject({
      included: true,
      agent: { decision: 'include', reason: 'On topic' },
      researcher: { decision: 'include', reason: 'Mine' },
    })
    expect(answer.papers[1]).toMatchObject({ included: null, agent: { decision: 'exclude' } })
    expect(Array.isArray(answer.searchLog)).toBe(true)
  })

  it('saves the researcher decision and announces it', async () => {
    const { project, queries, events } = setup()
    const [a] = savePapers({ db: project.db }, [source('10.1/a', 'A')])

    await queries.call('literature', 'papers.decide', {
      paperId: a.id,
      decision: 'exclude',
      reason: 'Wrong field',
    })

    expect(
      project.sqlite.prepare('select included from lit_papers where id = ?').get(a.id),
    ).toEqual({
      included: 0,
    })
    expect(project.sqlite.prepare('select by, decision, reason from lit_screening').get()).toEqual({
      by: 'researcher',
      decision: 'exclude',
      reason: 'Wrong field',
    })
    expect(events).toContainEqual({ type: 'data', module: 'literature', topic: 'papers' })
  })

  it('returns included papers with their evidence cells', async () => {
    const { project, queries } = setup()
    const [a, b] = savePapers({ db: project.db }, [source('10.1/a', 'A'), source('10.1/b', 'B')])
    setPaperIncluded(project.db, a.id, true)
    saveEvidence(project.db, [
      { paperId: a.id, column: 'method', value: 'GNN', passageId, confirmed: true },
      { paperId: b.id, column: 'method', value: 'X', passageId, confirmed: false },
    ])

    const answer = (await queries.call('literature', 'evidence.list', {})) as EvidenceTable

    expect(answer.papers).toHaveLength(1)
    expect(answer.papers[0]).toMatchObject({
      paperId: a.id,
      title: 'A',
      cells: [{ column: 'method', value: 'GNN', confirmed: true }],
    })
  })

  it('reads the stored PDF and the passage to highlight', async () => {
    const { project, queries } = setup()
    const [a, b] = savePapers({ db: project.db }, [source('10.1/a', 'A'), source('10.1/b', 'B')])
    project.db
      .update(lit_Papers)
      .set({ pdfPath: `pdfs/${a.id}.pdf`, pdfStatus: 'ok' })
      .where(eq(lit_Papers.id, a.id))
      .run()
    fs.mkdirSync(path.join(project.dir, 'pdfs'), { recursive: true })
    fs.writeFileSync(path.join(project.dir, 'pdfs', `${a.id}.pdf`), '%PDF-1.4\n')
    const saved = await replacePassages(
      { db: project.db },
      a.id,
      [{ text: 'Graph methods', page: 2, bbox: [1, 2, 3, 4], hidden: false, kind: 'text' }],
      embedder,
    )

    const answer = (await queries.call('literature', 'pdf.get', {
      paperId: a.id,
      passageId: saved[0].id,
    })) as PdfAnswer

    expect(new TextDecoder().decode(answer.data)).toContain('%PDF-')
    expect(answer.passage).toMatchObject({ id: saved[0].id, page: 2, bbox: [1, 2, 3, 4] })
    await expect(queries.call('literature', 'pdf.get', { paperId: b.id })).rejects.toThrow(
      /no pdf/i,
    )
  })
})
