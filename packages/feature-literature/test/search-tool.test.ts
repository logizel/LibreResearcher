import type { SourceId } from '@libre/contracts'
import { describe, expect, it, vi } from 'vitest'
import { sourceHttp } from '../src/sources/http'
import type { SourceClient, SourcePaper } from '../src/sources/types'
import { defaultSearchClients, searchSources } from '../src/tools/search'
import { setup } from './setup'

const paper = (doi: string, title: string, source: SourceId): SourcePaper => ({
  doi,
  title,
  year: 2023,
  authors: ['A'],
  sources: [source],
})

const client = (id: SourceId, papers: SourcePaper[], fail = false): SourceClient => ({
  id,
  search: async () => {
    if (fail) throw new Error('boom')
    return papers
  },
})

describe('searchSources', () => {
  it('searches in parallel, merges duplicates, saves before returning, and logs each source', async () => {
    const { project } = setup()
    const progress = vi.fn()
    const result = await searchSources(
      { db: project.db, secret: () => null, settings: {}, progress, jobId: 'job_1' },
      { text: 'graph', limit: 10 },
      {
        clients: [
          client('openalex', [paper('10.1/x', 'Graph A', 'openalex')]),
          client('crossref', [paper('10.1/X', 'Graph A', 'crossref')]),
        ],
      },
    )
    expect(result.papers).toHaveLength(1)
    expect(result.papers[0].sources.sort()).toEqual(['crossref', 'openalex'])
    expect(project.sqlite.prepare('select count(*) c from lit_papers').get()).toEqual({ c: 1 })
    expect(result.searchLog.map((l) => l.source).sort()).toEqual(['crossref', 'openalex'])
    expect(progress).toHaveBeenCalledWith(expect.stringContaining('openalex'), {
      source: 'openalex',
    })
  })

  it('keeps going when one source fails and logs it with zero results', async () => {
    const { project } = setup()
    const result = await searchSources(
      { db: project.db, secret: () => null, settings: {}, jobId: 'job_2' },
      { text: 'graph', limit: 10 },
      {
        clients: [
          client('openalex', [paper('10.1/x', 'Graph A', 'openalex')]),
          client('arxiv', [], true),
        ],
      },
    )
    expect(result.papers).toHaveLength(1)
    expect(result.errors).toEqual([{ source: 'arxiv', message: 'boom' }])
    expect(result.searchLog).toContainEqual(
      expect.objectContaining({ source: 'arxiv', resultCount: 0 }),
    )
  })

  it('does not count a source without its key as searched', async () => {
    const { project } = setup()
    const progress = vi.fn()
    const search = vi.fn(async () => [])
    const run = (key: string | null) =>
      searchSources(
        { db: project.db, secret: () => key, settings: {}, progress, jobId: `job_${key}` },
        { text: 'graph' },
        { clients: [{ id: 'core', needsKey: 'core', search }] },
      )

    expect((await run(null)).searchLog).toEqual([])
    expect(search).not.toHaveBeenCalled()
    expect(progress).toHaveBeenCalledWith(expect.stringMatching(/core was not searched.*key/i), {
      source: 'core',
    })
    expect((await run('k')).searchLog).toMatchObject([{ source: 'core', resultCount: 0 }])
  })

  it('needs a key for CORE, the one source that refuses searches without it', () => {
    expect(defaultSearchClients.filter((c) => c.needsKey).map((c) => c.id)).toEqual(['core'])
  })

  it('shares one request queue between searches that run side by side', () => {
    expect(sourceHttp()).toBe(sourceHttp())
  })
})
