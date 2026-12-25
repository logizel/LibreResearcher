import { describe, expect, it } from 'vitest'
import { savePapers, setPaperIncluded } from '../src/db/papers'
import { listPassages, replacePassages } from '../src/db/passages'
import { saveEvidence } from '../src/db/screening'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const embedder = {
  dimensions: 384,
  embed: async (texts: string[]) => texts.map(() => new Float32Array(384)),
}

const literature = () => createLiteratureModule({ evidence: { embedder } })

const source = (doi: string, title: string, abstract?: string) => ({
  doi,
  title,
  year: 2024,
  authors: [],
  sources: ['openalex' as const],
  abstract,
})

const cells = (project: ReturnType<typeof setup>['project']) =>
  project.sqlite
    .prepare(
      'select paper_id, column, value, passage_id, confirmed from lit_evidence order by column',
    )
    .all() as {
    paper_id: string
    column: string
    value: string
    passage_id: string
    confirmed: number
  }[]

describe('literature.evidence', () => {
  it('cites the abstract of a paper without a PDF and saves suggestions only', async () => {
    const script: string[] = []
    const { project, runner } = setup({ module: literature(), fakeScript: script })
    const [a, b] = savePapers({ db: project.db }, [
      source('10.1/a', 'Quantum mining', 'We run Grover search on 20 qubits against SHA-256.'),
      source('10.1/b', 'Off topic', 'Not included.'),
    ])
    setPaperIncluded(project.db, a.id, true)

    // The abstract becomes a passage inside the job, so the answer is read when the model is called.
    const abstractId = () => listPassages(project.db, a.id)[0]?.id
    Object.defineProperty(script, 0, {
      get: () =>
        JSON.stringify({
          evidence: [
            { paperId: a.id, column: 'method', value: 'Grover search', passageId: abstractId() },
            {
              paperId: a.id,
              column: 'dataset',
              value: 'Invented',
              passageId: 'pas_00000000-0000-4000-8000-000000000099',
            },
            { paperId: b.id, column: 'method', value: 'Not asked', passageId: abstractId() },
          ],
        }),
    })
    const job = runner.enqueue('literature', 'literature.evidence', {})
    await runner.tick()

    expect(runner.list().find((j) => j.id === job)?.status).toBe('succeeded')
    const passages = listPassages(project.db, a.id)
    expect(passages).toHaveLength(1)
    expect(passages[0]).toMatchObject({ page: 0, section: 'Abstract' })
    expect(listPassages(project.db, b.id)).toHaveLength(0)
    expect(cells(project)).toEqual([
      {
        paper_id: a.id,
        column: 'method',
        value: 'Grover search',
        passage_id: passages[0]?.id,
        confirmed: 0,
      },
    ])
  })

  it('leaves papers that already have cells alone', async () => {
    const { project, runner } = setup({ module: literature(), fakeScript: [] })
    const [a] = savePapers({ db: project.db }, [source('10.1/a', 'Done', 'Abstract.')])
    setPaperIncluded(project.db, a.id, true)
    const [p] = await replacePassages(
      { db: project.db },
      a.id,
      [{ text: 'We use GNNs.', page: 1, bbox: [0, 0, 1, 1], hidden: false, kind: 'text' }],
      embedder,
    )
    saveEvidence(project.db, [
      { paperId: a.id, column: 'method', value: 'GNN', passageId: p.id, confirmed: true },
    ])

    const job = runner.enqueue('literature', 'literature.evidence', {})
    await runner.tick()
    expect(runner.list().find((j) => j.id === job)?.status).toBe('succeeded')
    expect(cells(project)).toHaveLength(1)
  })
})

describe('evidence queries', () => {
  it('confirms one cell, then the row, never the whole table, and removes a cell', async () => {
    const { project, queries } = setup()
    const [a] = savePapers({ db: project.db }, [source('10.1/a', 'A', 'Abstract.')])
    setPaperIncluded(project.db, a.id, true)
    const [p] = await replacePassages(
      { db: project.db },
      a.id,
      [{ text: 'Text.', page: 1, bbox: [0, 0, 1, 1], hidden: false, kind: 'text' }],
      embedder,
    )
    saveEvidence(project.db, [
      { paperId: a.id, column: 'method', value: 'M', passageId: p.id, confirmed: false },
      { paperId: a.id, column: 'metric', value: 'F1', passageId: p.id, confirmed: false },
      { paperId: a.id, column: 'result', value: 'R', passageId: p.id, confirmed: false },
    ])

    await queries.call('literature', 'evidence.confirm', { paperId: a.id, column: 'method' })
    expect(cells(project).map((c) => [c.column, c.confirmed])).toEqual([
      ['method', 1],
      ['metric', 0],
      ['result', 0],
    ])
    await queries.call('literature', 'evidence.remove', { paperId: a.id, column: 'result' })
    await expect(queries.call('literature', 'evidence.confirm', {})).rejects.toThrow()
    await queries.call('literature', 'evidence.confirm', { paperId: a.id })
    expect(cells(project).map((c) => [c.column, c.confirmed])).toEqual([
      ['method', 1],
      ['metric', 1],
    ])

    const table = (await queries.call('literature', 'evidence.list', {})) as {
      papers: { text: string; cells: unknown[] }[]
      quotes: Record<string, { page: number }>
    }
    expect(table.papers[0]).toMatchObject({ text: 'pdf' })
    expect(table.quotes[p.id]).toMatchObject({ page: 1 })

    const overview = (await queries.call('literature', 'overview', undefined)) as {
      included: number
      evidence: { confirmed: number }
    }
    expect(overview).toMatchObject({ included: 1, evidence: { confirmed: 2 } })
  })
})
