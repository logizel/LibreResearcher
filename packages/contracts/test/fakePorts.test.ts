import { describe, expect, it } from 'vitest'
import { appRoutes, type PaperId, type PassageId, PortUnavailableError } from '../src'
import { createFakePorts, fixtures } from '../src/testing'

describe('fixtures', () => {
  it('has the documented shape', () => {
    expect(fixtures.papers).toHaveLength(3)
    expect(fixtures.passages).toHaveLength(9)
    expect(fixtures.runs).toHaveLength(2)
    expect(fixtures.evidence).toHaveLength(4)
    expect(fixtures.passages.filter((p) => p.kind === 'table')).toHaveLength(1)
    expect(fixtures.passages.filter((p) => p.hiddenTextFlag)).toHaveLength(1)
  })
})

describe('createFakePorts', () => {
  it('searchPassages never returns hidden-text passages', async () => {
    const ports = createFakePorts()
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    expect(hidden?.text.toLowerCase()).toContain('transformer')
    const hits = await ports.passages.searchPassages({ text: 'transformer' })
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((h) => !h.passage.hiddenTextFlag)).toBe(true)
  })

  it('searchPassages is case-insensitive, ranked, and honours limit and paperIds', async () => {
    const { passages } = createFakePorts()
    const all = await passages.searchPassages({ text: 'TRANSFORMER' })
    expect(all.map((h) => h.score)).toEqual([...all.map((h) => h.score)].sort((a, b) => b - a))
    // Like the real port: limit is kept to 8..15, and blank text finds nothing.
    const few = await passages.searchPassages({ text: 'transformer', limit: 1 })
    expect(few.length).toBe(Math.min(8, all.length))
    expect(await passages.searchPassages({ text: '  ' })).toEqual([])
    const target = fixtures.papers[0].id
    const scoped = await passages.searchPassages({ text: 'transformer', paperIds: [target] })
    expect(scoped.length).toBeGreaterThan(0)
    expect(scoped.every((h) => h.passage.paperId === target)).toBe(true)
    expect(await passages.searchPassages({ text: 'zzz-no-match' })).toEqual([])
  })

  it('listPassages gives visible passages without a question', async () => {
    const { passages } = createFakePorts()
    const listed = (await passages.listPassages?.({})) ?? []
    expect(listed.length).toBe(fixtures.passages.filter((p) => !p.hiddenTextFlag).length)
    const target = fixtures.papers[0].id
    const scoped = (await passages.listPassages?.({ paperIds: [target] })) ?? []
    expect(scoped.every((p) => p.paperId === target)).toBe(true)
  })

  it('getPassage / getPaper / getRun return fixtures or null', async () => {
    const ports = createFakePorts()
    expect(await ports.passages.getPassage(fixtures.passages[0].id)).toEqual(fixtures.passages[0])
    expect(await ports.passages.getPassage('pas_missing' as PassageId)).toBeNull()
    expect(await ports.papers.getPaper(fixtures.papers[0].id)).toEqual(fixtures.papers[0])
    expect(await ports.papers.getPaper('pap_missing' as PaperId)).toBeNull()
    expect(await ports.runs.getRun(fixtures.runs[0].id)).toEqual(fixtures.runs[0])
    expect(await ports.runs.listRuns()).toEqual(fixtures.runs)
  })

  it('getPassage returns null for hidden-text passages', async () => {
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    expect(hidden).toBeDefined()
    expect(await createFakePorts().passages.getPassage(hidden?.id as PassageId)).toBeNull()
  })

  it('listPapers filters by inclusion decision', async () => {
    const { papers } = createFakePorts()
    expect(await papers.listPapers()).toEqual(fixtures.papers)
    const included = await papers.listPapers({ included: true })
    const excluded = await papers.listPapers({ included: false })
    expect(included.length + excluded.length).toBe(fixtures.papers.length)
    expect(included.length).toBeGreaterThan(0)
    expect(excluded.length).toBeGreaterThan(0)
  })

  it('getConfirmedTable returns only confirmed cells', async () => {
    const table = await createFakePorts().evidence.getConfirmedTable()
    expect(table.length).toBeGreaterThan(0)
    expect(table.every((c) => c.confirmed)).toBe(true)
  })

  it('searchPapers filters by title substring and year range', async () => {
    const { search } = createFakePorts()
    const first = fixtures.papers[0]
    const word = first.title.split(' ')[0].toUpperCase()
    const byTitle = await search.searchPapers({ text: word })
    expect(byTitle.map((p) => p.id)).toContain(first.id)
    expect(await search.searchPapers({ text: first.title, yearFrom: first.year + 1 })).toEqual([])
    expect(await search.searchPapers({ text: first.title, yearTo: first.year - 1 })).toEqual([])
    expect(await search.searchPapers({ text: '', limit: 2 })).toHaveLength(2)
  })

  it('embed is deterministic with 8 dimensions', async () => {
    const [x, y, z] = await createFakePorts().embed.embed(['a', 'a', 'b'])
    expect(x).toBeInstanceOf(Float32Array)
    expect(x).toHaveLength(8)
    expect(x.every((v, i) => v === y[i])).toBe(true)
    expect(x.some((v, i) => v !== z[i])).toBe(true)
  })

  it('applies overrides', async () => {
    const ports = createFakePorts({ runs: { getRun: async () => null, listRuns: async () => [] } })
    expect(await ports.runs.listRuns()).toEqual([])
    expect(await ports.papers.listPapers()).toHaveLength(3)
  })
})

describe('appRoutes', () => {
  it('builds paper links with an optional passage query', () => {
    expect(appRoutes.paper('pap_1' as PaperId, 'pas_2' as PassageId)).toBe(
      '/literature/paper/pap_1?passage=pas_2',
    )
    expect(appRoutes.paper('pap_1' as PaperId)).toBe('/literature/paper/pap_1')
  })
})

describe('PortUnavailableError', () => {
  it('carries the port name', () => {
    const e = new PortUnavailableError('runs')
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('PortUnavailableError')
    expect(e.port).toBe('runs')
  })
})
