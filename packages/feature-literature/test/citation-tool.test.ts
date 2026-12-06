import { describe, expect, it } from 'vitest'
import { getStoredPaper, savePapers } from '../src/db/papers'
import type { SourceClient, SourcePaper } from '../src/sources/types'
import { chaseCitations } from '../src/tools/citations'
import { setup } from './setup'

const base: SourcePaper = {
  doi: '10.1/base',
  title: 'Base Paper',
  year: 2021,
  authors: ['Ada Lovelace'],
  sources: ['openalex'],
}

const reference: SourcePaper = {
  doi: '10.1/ref',
  title: 'Referenced Paper',
  year: 2019,
  authors: ['Grace Hopper'],
  sources: ['openalex'],
}

const citing: SourcePaper = {
  doi: '10.1/citing',
  title: 'Citing Paper',
  year: 2024,
  authors: ['Alan Turing'],
  sources: ['openalex'],
}

const client = (
  id: 'openalex' | 'semanticscholar',
  citations: SourceClient['citations'],
): SourceClient => ({ id, search: async () => [], citations })

describe('chaseCitations', () => {
  it('saves both directions, reports a failing source, and does not duplicate on a re-run', async () => {
    const { project } = setup()
    const [seed] = savePapers({ db: project.db }, [base])
    const stored = getStoredPaper(project.db, seed.id)
    if (!stored) throw new Error('seeded paper is missing')

    const good = client('openalex', async () => ({ references: [reference], citing: [citing] }))
    const bad = client('semanticscholar', async () => {
      throw new Error('service down')
    })
    const ctx = { db: project.db, secret: () => null, settings: {} }

    const result = await chaseCitations(ctx, stored, { clients: [good, bad] })
    expect(result.errors).toEqual([{ source: 'semanticscholar', message: 'service down' }])

    const refId = result.papers.find((p) => p.doi === '10.1/ref')?.id
    const citingId = result.papers.find((p) => p.doi === '10.1/citing')?.id
    expect(refId).toBeDefined()
    expect(citingId).toBeDefined()

    const rows = project.sqlite.prepare('select * from lit_citations').all()
    expect(rows).toHaveLength(2)
    expect(rows).toContainEqual({ citing_paper_id: seed.id, cited_paper_id: refId })
    expect(rows).toContainEqual({ citing_paper_id: citingId, cited_paper_id: seed.id })

    await chaseCitations(ctx, stored, { clients: [good, bad] })
    expect(project.sqlite.prepare('select count(*) c from lit_citations').get()).toEqual({ c: 2 })
  })
})
