import type { PaperId, PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { savePapers, setPaperIncluded } from '../src/db/papers'
import { replacePassages } from '../src/db/passages'
import { saveEvidence } from '../src/db/screening'
import { createPorts } from '../src/ports'
import type { SourcePaper } from '../src/sources/types'
import { setup } from './setup'

const source = (doi: string, title: string): SourcePaper => ({
  doi,
  title,
  year: 2023,
  authors: ['Ada Lovelace'],
  sources: ['openalex'],
})

describe('literature ports', () => {
  it('serves papers without source ids and filters on the included flag', async () => {
    const { project, context } = setup()
    const saved = savePapers({ db: project.db }, [
      source('10.1/a', 'Paper A'),
      source('10.1/b', 'Paper B'),
    ])
    setPaperIncluded(project.db, saved[0].id, true)

    const ports = createPorts(context)

    expect(await ports.papers?.listPapers()).toHaveLength(2)
    expect(await ports.papers?.listPapers({ included: true })).toEqual([
      expect.objectContaining({ id: saved[0].id }),
    ])
    const paper = await ports.papers?.getPaper(saved[1].id)
    expect(paper).toMatchObject({ id: saved[1].id, title: 'Paper B' })
    expect(paper).not.toHaveProperty('sourceIds')
    expect(typeof ports.search?.searchPapers).toBe('function')
  })

  it('serves visible passages and embeddings through the ports', async () => {
    const { project, context } = setup()
    const embedder = {
      dimensions: 384,
      embed: async (texts: string[]) =>
        texts.map((_, i) => {
          const v = new Float32Array(384)
          v[i % 384] = 1
          return v
        }),
    }
    const reranker = { rank: async (_q: string, passages: unknown[]) => passages.map(() => 1) }
    const paperId = 'pap_00000000-0000-4000-8000-000000000001' as PaperId
    const saved = await replacePassages(
      { db: project.db },
      paperId,
      [
        {
          text: 'Graph neural networks',
          page: 1,
          bbox: [0, 0, 1, 1],
          hidden: false,
          kind: 'text',
        },
        { text: 'Graph secrets', page: 1, bbox: [0, 0, 1, 1], hidden: true, kind: 'text' },
      ],
      embedder,
    )

    const ports = createPorts(context, { embedder, reranker })

    expect(await ports.passages?.getPassage(saved[1].id)).toBeNull()
    expect(await ports.passages?.getPassage(saved[0].id)).toMatchObject({
      text: 'Graph neural networks',
    })
    const hits = await ports.passages?.searchPassages({ text: 'graph' })
    expect(hits?.map((hit) => hit.passage.id)).toEqual([saved[0].id])
    const vectors = await ports.embed?.embed(['x'])
    expect(vectors).toHaveLength(1)
    expect(vectors?.[0]).toBeInstanceOf(Float32Array)
    expect(vectors?.[0]).toHaveLength(384)
    expect((await ports.passages?.listPassages?.({}))?.map((p) => p.id)).toEqual([saved[0].id])
    expect(await ports.passages?.listPassages?.({ paperIds: [] })).toEqual([])
  })

  it('serves the approved brief and the search log', async () => {
    const { project, context } = setup()
    const ports = createPorts(context)
    expect(await ports.papers?.getBrief?.()).toBeNull()
    project.sqlite
      .prepare(
        "insert into lit_plans (job_id, topic, venue, year_from, year_to, brief, sub_questions, queries, approved, created_at, updated_at) values ('j', 't', 'v', 2020, 2024, ?, '[]', '[]', 1, 1, 1)",
      )
      .run(JSON.stringify({ summary: 'S', inclusionCriteria: [], exclusionCriteria: [] }))
    project.sqlite
      .prepare(
        "insert into lit_search_log (id, source, query, result_count, ts) values ('s', 'arxiv', 'graphs', 3, 5)",
      )
      .run()
    expect(await ports.papers?.getBrief?.()).toMatchObject({ summary: 'S' })
    expect(await ports.papers?.listSearchLog?.()).toEqual([
      { source: 'arxiv', query: 'graphs', subQuestionId: undefined, resultCount: 3, ts: 5 },
    ])
  })

  it('serves only confirmed evidence cells through the port', async () => {
    const { project, context } = setup()
    const [paper] = savePapers({ db: project.db }, [
      { doi: '10.1/a', title: 'A', year: 2024, authors: [], sources: ['crossref'] },
    ])
    const passageId = 'pas_00000000-0000-4000-8000-000000000001' as PassageId
    saveEvidence(project.db, [
      {
        paperId: paper.id,
        column: 'method',
        value: 'GNN',
        passageId,
        confirmed: true,
      },
      {
        paperId: paper.id,
        column: 'dataset',
        value: 'Cora',
        passageId,
        confirmed: false,
      },
    ])

    const ports = createPorts(context)

    expect(await ports.evidence?.getConfirmedTable()).toEqual([
      { paperId: paper.id, column: 'method', value: 'GNN', passageId, confirmed: true },
    ])
  })
})
