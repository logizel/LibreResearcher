import type { PaperId, PlannerOutput } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { savePapers } from '../src/db/papers'
import { savePlan } from '../src/db/plans'
import type { SourceClient, SourcePaper } from '../src/sources/types'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const paper = (doi: string, title: string, abstract = ''): SourcePaper => ({
  doi,
  title,
  abstract,
  year: 2023,
  authors: [],
  sources: ['openalex'],
})

describe('screening a library that is larger than one run', () => {
  // The first grokking run: 1,045 papers, and the paper that founded the topic came after place
  // 100, behind papers about neural networks in general.
  it('reads the papers of the topic first, then follows the citations of the included ones', async () => {
    const asked: string[] = []
    const client: SourceClient = {
      id: 'openalex',
      search: async () => [],
      citations: async (p) => {
        asked.push(p.title)
        return {
          references: [
            paper('10.1/ref', 'The slingshot mechanism', 'Grokking without weight decay.'),
            paper('10.1/off', 'Cooking rice', 'Food.'),
          ],
          citing: [],
        }
      },
    }
    const script: string[] = []
    const { project, runner, events } = setup({
      module: createLiteratureModule({ follow: { citationClients: [client] } }),
      fakeScript: script,
    })
    const subQuestion =
      'sq_00000000-0000-4000-8000-000000000001' as PlannerOutput['subQuestions'][number]['id']
    savePlan(project.db, {
      jobId: 'job_1',
      approved: true,
      input: {
        topic: 'Grokking in neural networks',
        venue: 'ICLR',
        yearFrom: 2019,
        yearTo: 2026,
      },
      output: {
        brief: { summary: 'Grokking.', inclusionCriteria: [], exclusionCriteria: [] },
        subQuestions: [{ id: subQuestion, text: 'Why does it happen?' }],
        queries: [{ text: 'grokking neural networks', synonyms: [], subQuestionId: subQuestion }],
      },
    })
    savePapers({ db: project.db }, [
      ...Array.from({ length: 110 }, (_, i) =>
        paper(`10.2/${i}`, `Neural networks for application ${i}`, 'Neural networks.'),
      ),
    ])
    const [key] = savePapers({ db: project.db }, [
      paper('10.1/key', 'Generalization beyond overfitting', 'We call this grokking.'),
    ])
    const include = JSON.stringify({
      decisions: [{ paperId: key?.id, decision: 'include', reason: 'on topic' }],
    })
    script.push(...Array.from({ length: 20 }, () => include))

    runner.enqueue('literature', 'literature.screen', {})
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    const payload = approval?.payload as { decisions: { paperId: PaperId }[] } | undefined
    expect(payload?.decisions.map((d) => d.paperId)).toContain(key?.id)
    // Not "less relevant papers wait": how many, and nothing more than is known.
    expect(JSON.stringify(events)).toContain('11 papers were not screened.')

    runner.respond(approval?.id ?? '', { decision: 'approved' })
    await runner.tick()
    await runner.tick()
    expect(asked).toEqual(['Generalization beyond overfitting'])
    const titles = project.sqlite
      .prepare('select title, included from lit_papers where doi in (?, ?)')
      .all('10.1/ref', '10.1/off')
    // The new paper waits for the researcher's next screening; one off the topic is left out.
    expect(titles).toEqual([{ title: 'The slingshot mechanism', included: null }])
    expect(JSON.stringify(events)).toContain('1 new papers found through the citations of 1')

    // The same paper is followed once: with its references stored there is nothing new to ask.
    const again = runner.list().filter((j) => j.type === 'literature.followCitations')
    expect(again).toHaveLength(1)
    expect(again[0]?.status).toBe('succeeded')
  })
})
