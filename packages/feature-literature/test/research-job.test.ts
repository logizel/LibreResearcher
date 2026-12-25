import { PlannerOutputSchema } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { savePlan } from '../src/db/plans'
import type { SourcePaper } from '../src/sources/types'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const plan = PlannerOutputSchema.parse({
  brief: { summary: 'S', inclusionCriteria: ['I'], exclusionCriteria: ['E'] },
  subQuestions: [{ id: 'q1', text: 'How?' }],
  queries: [{ subQuestionId: 'q1', text: 'graph', synonyms: [] }],
})

const input = { topic: 'graphs', venue: 'Conf', yearFrom: 2020, yearTo: 2024 }

const found: SourcePaper = {
  doi: '10.1/a',
  title: 'Graph A',
  year: 2022,
  authors: ['Ada Lovelace'],
  sources: ['openalex'],
}

const noId: SourcePaper = {
  title: 'Graph B',
  year: 2023,
  authors: ['Grace Hopper'],
  sources: ['crossref'],
}

const reference: SourcePaper = {
  doi: '10.1/ref',
  title: 'Graph methods referenced',
  year: 2021,
  authors: ['Alan Turing'],
  sources: ['openalex'],
}

describe('literature.research', () => {
  it('searches with the approved years, chases citations, and is safe to re-run', async () => {
    const requests: { yearFrom?: number; yearTo?: number }[] = []
    const { project, runner, events } = setup({
      module: createLiteratureModule({
        research: {
          clients: [
            {
              id: 'openalex',
              search: async (req) => {
                requests.push(req)
                return [found, noId]
              },
            },
          ],
          citationClients: [
            {
              id: 'openalex',
              search: async () => [],
              citations: async () => ({
                // Only the in-range paper on the topic is kept.
                references: [reference, { ...reference, doi: '10.1/old', year: 2010 }],
                citing: [{ ...reference, doi: '10.1/off', title: 'Bird songs' }],
              }),
            },
          ],
        },
      }),
    })
    savePlan(project.db, { jobId: 'job_seed', input, output: plan, approved: true })

    runner.enqueue('literature', 'literature.research', {
      subQuestion: { id: 'q1', text: 'How?' },
      queries: [{ subQuestionId: 'q1', text: 'graph', synonyms: [] }],
    })
    await runner.tick()

    const job = runner.list().find((j) => j.type === 'literature.research')
    expect(job?.status).toBe('succeeded')
    expect(requests[0]).toMatchObject({ yearFrom: 2020, yearTo: 2024 })
    expect(project.sqlite.prepare('select count(*) c from lit_papers').get()).toEqual({ c: 3 })
    expect(project.sqlite.prepare('select count(*) c from lit_citations').get()).toEqual({ c: 1 })
    expect(project.sqlite.prepare('select sub_question_id from lit_search_log').all()).toEqual([
      { sub_question_id: 'q1' },
    ])

    project.sqlite.prepare("update core_jobs set status = 'queued' where id = ?").run(job?.id)
    await runner.tick()

    expect(project.sqlite.prepare('select count(*) c from lit_papers').get()).toEqual({ c: 3 })
    expect(project.sqlite.prepare('select count(*) c from lit_citations').get()).toEqual({ c: 1 })
    expect(project.sqlite.prepare('select count(*) c from lit_search_log').get()).toEqual({ c: 1 })
    expect(events).toContainEqual({ type: 'data', module: 'literature', topic: 'papers' })
  })

  it('asks a busy source again later, and then counts it as searched', async () => {
    let calls = 0
    const waits: number[] = []
    const { project, runner, events } = setup({
      module: createLiteratureModule({
        research: {
          clients: [
            {
              id: 'openalex',
              search: async () => {
                calls++
                if (calls === 1) throw new Error('openalex is limiting requests (HTTP 429).')
                return [found]
              },
            },
            { id: 'arxiv', search: async () => [noId] },
          ],
          citationClients: [],
          wait: async (ms) => void waits.push(ms),
        },
      }),
    })
    savePlan(project.db, { jobId: 'job_seed', input, output: plan, approved: true })
    runner.enqueue('literature', 'literature.research', {
      subQuestion: { id: 'q1', text: 'How?' },
      queries: [{ subQuestionId: 'q1', text: 'graph', synonyms: [] }],
    })
    await runner.tick()
    expect(waits).toEqual([30_000])
    expect(calls).toBe(2)
    expect(
      project.sqlite.prepare('select source, result_count n, error from lit_search_log').all(),
    ).toEqual(
      expect.arrayContaining([
        { source: 'openalex', n: 1, error: null },
        { source: 'arxiv', n: 1, error: null },
      ]),
    )
    expect(JSON.stringify(events)).not.toContain('searches failed')
  })
})
