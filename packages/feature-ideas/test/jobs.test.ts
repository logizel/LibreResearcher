import type { AgentId, ModelRegistry } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { createFakeModel } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { createPorts } from '../src/ports'
import { setup } from './setup'

/** Each agent gets its own models, each answering its own script in order. */
function registry(scripts: Partial<Record<AgentId, string[][]>>): ModelRegistry {
  const built = new Map<AgentId, ReturnType<ModelRegistry['forAgent']>>()
  return {
    forAgent(agentId) {
      let models = built.get(agentId)
      if (!models) {
        models = (scripts[agentId] ?? [[]]).map((script, i) => ({
          ref: { providerId: `p${i}`, modelId: `${agentId}-${i}` },
          model: createFakeModel(script),
        }))
        built.set(agentId, models)
      }
      return models
    },
  }
}

const cited = fixtures.evidence.find((c) => c.confirmed)?.passageId
const madeUp = 'pas_00000000-0000-4000-8000-000000000999'

describe('ideas jobs', () => {
  it('proposes gaps with several models, reviews them anonymously, debates, and records the pick', async () => {
    expect(cited).toBeDefined()
    const proposal = (description: string) =>
      JSON.stringify({
        gaps: [
          { kind: 'empty_cell', description, evidence: [cited, madeUp] },
          { kind: 'contradiction', description: 'No evidence at all', evidence: [madeUp] },
        ],
      })
    const review = JSON.stringify({
      reviews: [
        { label: 'G1', score: 5, reason: 'clear' },
        { label: 'Gap 2', score: '2', reason: 'weak' }, // a small model's spelling
      ],
    })
    const args = (claim: string, attacks?: number) =>
      JSON.stringify({ arguments: [{ claim, supports: [cited, madeUp], attacks }] })
    // The novelty check runs first for each gap: its searches, then two comparisons, with the
    // library and with the papers found online.
    const queries = JSON.stringify({ question: 'q?', queries: ['attention'] })
    const nothing = JSON.stringify({ matches: [] })
    const models = registry({
      gapFinder: [
        [proposal('Gap from model one'), review],
        [proposal('Gap from model two'), review],
      ],
      ideaDebate: [
        [
          queries,
          nothing,
          nothing,
          args('It matters'),
          // A small model's answer: the number as text and a placeholder id, which is dropped.
          JSON.stringify({
            arguments: [{ claim: 'Too small', supports: ['pas_...'], attacks: '1' }],
          }),
          queries,
          nothing,
          nothing,
          args('It matters too'),
          // The second skeptic answers in the wrong shape twice; the debate goes on without it.
          '{}',
          '{"argument": "Still small"}',
        ],
      ],
    })
    const { runner, project, context } = setup({ models })

    runner.enqueue('ideas', 'ideas.findGaps', {})
    await runner.tick()

    const find = runner.list().find((j) => j.type === 'ideas.findGaps')
    expect(find?.status).toBe('succeeded')
    // The gap with no passage the model was shown is dropped; the made-up id is removed.
    const rows = project.sqlite
      .prepare('select description, evidence, score from idea_gaps order by description')
      .all() as { description: string; evidence: string; score: number }[]
    expect(rows.map((r) => r.description)).toEqual(['Gap from model one', 'Gap from model two'])
    expect(rows.every((r) => JSON.parse(r.evidence).join() === cited)).toBe(true)
    // Both reviews count, the loosely written one too.
    expect(rows.every((r) => typeof r.score === 'number')).toBe(true)

    const debate = runner.list().find((j) => j.type === 'ideas.debate')
    expect(debate?.status).toBe('waiting_approval')
    const [approval] = runner.listApprovals('pending')
    expect(approval?.kind).toBe('chosen_gap')
    const maps = project.sqlite.prepare('select map from idea_debates').all() as { map: string }[]
    expect(maps).toHaveLength(2)
    const first = JSON.parse(maps[0]?.map ?? '{}')
    expect(first.arguments.map((a: { role: string }) => a.role)).toEqual([
      'advocate',
      'skeptic',
      'novelty',
    ])
    expect(first.arguments[1].attacks).toBe(0)
    expect(first.arguments[0].supports).toEqual([cited])
    const second = JSON.parse(maps[1]?.map ?? '{}')
    expect(second.arguments.map((a: { role: string }) => a.role)).toEqual(['advocate', 'novelty'])

    const pick = (approval?.payload as { gaps?: { id: string }[] } | undefined)?.gaps?.[1]?.id
    runner.respond(approval?.id as never, { decision: 'approved', value: { gapId: pick } })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'ideas.debate')?.status).toBe('succeeded')

    const port = createPorts(context).ideas
    expect((await port?.getChosenGap())?.id).toBe(pick)
    expect(await port?.listGaps()).toHaveLength(2)
  })

  it('does not debate or recommend a gap that a paper of the library already answers', async () => {
    const passage = fixtures.passages.find((p) => p.id === cited)
    const words = (passage?.text ?? '').split(/\s+/).slice(0, 8).join(' ')
    const propose = (...descriptions: string[]) =>
      JSON.stringify({
        gaps: descriptions.map((d) => ({ kind: 'empty_cell', description: d, evidence: [cited] })),
      })
    const review = JSON.stringify({
      reviews: [1, 2].map((n) => ({ label: `G${n}`, score: 4, reason: 'ok' })),
    })
    // The library search finds the cited passage for this exact text.
    const queries = JSON.stringify({ question: words, queries: [words] })
    const models = registry({
      gapFinder: [[propose('Gap A', 'Gap B'), review]],
      ideaDebate: [
        [
          queries,
          JSON.stringify({ matches: [{ source: 'L1', answers: 'fully', quote: words, why: 'x' }] }),
          queries,
          JSON.stringify({ matches: [] }),
          JSON.stringify({ arguments: [{ claim: 'For' }] }),
          JSON.stringify({ arguments: [{ claim: 'Against', attacks: 1 }] }),
        ],
      ],
    })
    const { runner, project } = setup({ models })
    runner.enqueue('ideas', 'ideas.findGaps', {})
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    const payload = approval?.payload as {
      gapId: string
      gaps: { id: string; novelty: { verdict: string; summary: string } }[]
    }
    expect(payload.gaps.map((g) => g.novelty.verdict)).toEqual(['answered', 'not_found'])
    expect(payload.gaps[0]?.novelty.summary).toMatch(/Already answered by .* in your library/)
    expect(payload.gapId).toBe(payload.gaps[1]?.id)
    const maps = project.sqlite.prepare('select map from idea_debates').all() as { map: string }[]
    const roles = maps.map((m) => JSON.parse(m.map).arguments.map((a: { role: string }) => a.role))
    expect(roles).toContainEqual(['novelty'])
    expect(roles).toContainEqual(['advocate', 'skeptic', 'novelty'])
  })

  it.each([
    ['was not checked', ['no json', 'still no json'], 'not_checked'],
    [
      'a paper may answer in full',
      [
        JSON.stringify({
          matches: [{ source: 'L1', answers: 'fully', quote: 'words that are not there' }],
        }),
      ],
      'partly',
    ],
  ])('recommends an open gap over a better scored one that %s', async (_name, first, verdict) => {
    const words = (fixtures.passages.find((p) => p.id === cited)?.text ?? '')
      .split(/\s+/)
      .slice(0, 8)
      .join(' ')
    const queries = JSON.stringify({ question: words, queries: [words] })
    const argue = [
      JSON.stringify({ arguments: [{ claim: 'For", "supports": ["pas_1"], "attacks": 2}, {' }] }),
      JSON.stringify({ arguments: [{ claim: 'Against', attacks: 1 }] }),
    ]
    const models = registry({
      gapFinder: [
        [
          JSON.stringify({
            gaps: ['Gap A', 'Gap B'].map((description) => ({
              kind: 'empty_cell',
              description,
              evidence: [cited],
            })),
          }),
          JSON.stringify({
            reviews: [1, 2].map((n) => ({ label: `G${n}`, score: 6 - n, reason: 'ok' })),
          }),
        ],
      ],
      ideaDebate: [
        [queries, ...first, ...argue, queries, JSON.stringify({ matches: [] }), ...argue],
      ],
    })
    const { runner, project } = setup({ models })
    runner.enqueue('ideas', 'ideas.findGaps', {})
    await runner.tick()
    const payload = runner.listApprovals('pending')[0]?.payload as {
      gapId: string
      gaps: { id: string; novelty: { verdict: string } }[]
    }
    expect(payload.gaps.map((g) => g.novelty.verdict)).toEqual([verdict, 'not_found'])
    expect(payload.gapId).toBe(payload.gaps[1]?.id)
    // Leftovers of the model's JSON never reach the researcher.
    const maps = project.sqlite.prepare('select map from idea_debates').all() as { map: string }[]
    expect(JSON.parse(maps[0]?.map ?? '{}').arguments[0].claim).toBe('For')
  })

  it('fails with a clear message before the evidence table is confirmed', async () => {
    const { runner } = setup({ models: registry({}) })
    // The fake evidence port always has cells, so empty it for this test through the module.
    const { ideasModule } = await import('../src/worker')
    const job = ideasModule.jobs.find((j) => j.type === 'ideas.findGaps')
    await expect(
      job?.run(
        {
          ports: {
            evidence: { getConfirmedTable: async () => [] },
            papers: { getPaper: async () => null },
          },
          models: registry({}),
          signal: new AbortController().signal,
          getCheckpoint: () => null,
          progress: () => {},
        } as never,
        {},
      ),
    ).rejects.toThrow(/Confirm it on the Evidence screen/)
    expect(runner.list()).toEqual([])
  })

  it('says why when no gap finder could answer, such as a rate limit', async () => {
    const { ideasModule } = await import('../src/worker')
    const job = ideasModule.jobs.find((j) => j.type === 'ideas.findGaps')
    const model = createFakeModel()
    Object.assign(model, {
      doGenerate: async () => {
        throw new Error('Rate limit reached on tokens per day')
      },
    })
    const cell = fixtures.evidence.find((c) => c.confirmed)
    const passage = fixtures.passages.find((p) => p.id === cell?.passageId)
    await expect(
      job?.run(
        {
          ports: {
            evidence: { getConfirmedTable: async () => [cell] },
            papers: { getPaper: async () => null },
            passages: { getPassage: async () => passage },
          },
          models: {
            forAgent: () => [{ ref: { providerId: 'groq', modelId: 'm' }, model }],
          },
          signal: new AbortController().signal,
          getCheckpoint: () => null,
          progress: () => {},
          audit: () => {},
          step: () => {},
          checkpoint: () => {},
        } as never,
        {},
      ),
    ).rejects.toThrow(
      "The gap finder could not answer: The provider's daily limit for this model is used up.",
    )
  })
})
