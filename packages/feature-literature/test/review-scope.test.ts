import type { ModelRegistry, Paper } from '@libre/contracts'
import { createFakeModel } from '@libre/core'
import type { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { savePapers, setPaperIncluded } from '../src/db/papers'
import { savePlan } from '../src/db/plans'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const embedder = {
  dimensions: 384,
  embed: async (texts: string[]) => texts.map(() => new Float32Array(384)),
}

/** A model whose prompts the test can read back. */
function recorder() {
  const model = createFakeModel([JSON.stringify({ decisions: [], evidence: [] })])
  const models: ModelRegistry = {
    forAgent: () => [{ ref: { providerId: 'fake', modelId: 'fake' }, model }],
  }
  const prompts = () =>
    (model as MockLanguageModelV4).doGenerateCalls.map((call) => JSON.stringify(call.prompt))
  return { models, prompts }
}

const start = () => {
  const { models, prompts } = recorder()
  const module = createLiteratureModule({
    screening: { rank: (papers: Paper[]) => papers },
    evidence: { embedder },
  })
  const app = setup({ module, models })
  const [paper] = savePapers({ db: app.project.db }, [
    {
      doi: '10.1/a',
      title: 'Quantum annealers in particle physics',
      year: 2024,
      authors: [],
      abstract: 'We anneal.',
      sources: ['openalex' as const],
    },
  ])
  return { ...app, prompts, paper }
}

const approvePlan = (db: ReturnType<typeof setup>['project']['db'], approved = true) =>
  savePlan(db, {
    jobId: 'job_1',
    input: {
      topic: 'Bitcoin mining on quantum chips',
      venue: 'IEEE Access',
      yearFrom: 2019,
      yearTo: 2026,
    },
    output: {
      brief: {
        summary: 'Whether a quantum chip can beat an ASIC at proof of work.',
        inclusionCriteria: ['Studies SHA-256 or proof of work'],
        exclusionCriteria: ['Quantum physics with no link to mining'],
      },
      subQuestions: [{ id: 'sq1', text: 'How many qubits does Grover mining need?' }],
      queries: [],
    },
    approved,
  })

const scope = [
  'Bitcoin mining on quantum chips',
  'Whether a quantum chip can beat an ASIC at proof of work.',
  'How many qubits does Grover mining need?',
  'Studies SHA-256 or proof of work',
  'Quantum physics with no link to mining',
]

describe('what the literature agents know about the review', () => {
  it('gives the screening agent the topic, the questions and the criteria', async () => {
    const { project, runner, prompts } = start()
    approvePlan(project.db)
    runner.enqueue('literature', 'literature.screen', {})
    await runner.tick()
    expect(prompts()).toHaveLength(1)
    for (const text of scope) expect(prompts()[0]).toContain(text)
  })

  it('gives the evidence agent the topic and the questions', async () => {
    const { project, runner, prompts, paper } = start()
    approvePlan(project.db)
    setPaperIncluded(project.db, paper.id, true)
    runner.enqueue('literature', 'literature.evidence', {})
    await runner.tick()
    expect(prompts()[0]).toContain('How many qubits does Grover mining need?')
  })

  it('screens against the project topic when no plan is approved', async () => {
    const { project, runner, prompts } = start()
    approvePlan(project.db, false)
    project.sqlite
      .prepare(
        "insert into core_project values ('prj_1', 'P', 'Mining with qubits', 'IEEE', 2019, 2026, 1)",
      )
      .run()
    runner.enqueue('literature', 'literature.screen', {})
    await runner.tick()
    expect(prompts()[0]).toContain('Mining with qubits')
    expect(prompts()[0]).not.toContain('Studies SHA-256 or proof of work')
    expect(prompts()[0]).not.toContain('one of the review questions')
  })
})
