import { PlannerOutputSchema } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const plan = PlannerOutputSchema.parse({
  brief: { summary: 'S', inclusionCriteria: ['I'], exclusionCriteria: ['E'] },
  subQuestions: [
    { id: 'q1', text: 'First?' },
    { id: 'q2', text: 'Second?' },
  ],
  queries: [
    { subQuestionId: 'q1', text: 'first query', synonyms: ['one'] },
    { subQuestionId: 'q2', text: 'second query', synonyms: [] },
  ],
})

const input = { topic: 'graphs', venue: 'Conf', yearFrom: 2020, yearTo: 2024 }

describe('literature.plan', () => {
  it('generates once, waits for approval, then starts one research job per sub-question', async () => {
    const { project, runner, events } = setup({
      module: createLiteratureModule({ research: { clients: [] } }),
      fakeScript: [JSON.stringify(plan)],
    })
    runner.enqueue('literature', 'literature.plan', input)
    await runner.tick()
    expect(runner.list()[0].status).toBe('waiting_approval')
    expect(runner.listApprovals('pending')[0]).toMatchObject({ key: 'plan', kind: 'plan' })

    runner.respond(runner.listApprovals('pending')[0].id, { decision: 'approved' })
    await runner.tick()

    expect(runner.list().find((j) => j.type === 'literature.plan')?.status).toBe('succeeded')
    const research = runner.list().filter((j) => j.type === 'literature.research')
    expect(research).toHaveLength(2)
    expect(research.map((j) => j.input)).toEqual([
      { subQuestion: plan.subQuestions[0], queries: [plan.queries[0]] },
      { subQuestion: plan.subQuestions[1], queries: [plan.queries[1]] },
    ])
    expect(
      project.sqlite
        .prepare('select approved from lit_plans where job_id = ?')
        .get(runner.list().find((j) => j.type === 'literature.plan')?.id),
    ).toEqual({ approved: 1 })
    expect(events).toContainEqual({ type: 'data', module: 'literature', topic: 'plan' })
  })

  it('rejects an invalid edited plan and starts nothing', async () => {
    const { project, runner } = setup({
      module: createLiteratureModule({ research: { clients: [] } }),
      fakeScript: [JSON.stringify(plan)],
    })
    runner.enqueue('literature', 'literature.plan', input)
    await runner.tick()
    runner.respond(runner.listApprovals('pending')[0].id, {
      decision: 'edited',
      value: { brief: {} },
    })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'literature.plan')).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/edited plan is not valid/i),
    })
    expect(runner.list().filter((j) => j.type === 'literature.research')).toEqual([])
    expect(project.sqlite.prepare('select count(*) c from lit_plans').get()).toEqual({ c: 1 })
  })
})
