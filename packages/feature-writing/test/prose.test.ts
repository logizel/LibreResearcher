import type { AgentId, ModelRegistry, PassageId } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { createFakeModel, listAudit } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { proseCheck } from '../src/checks/prose'
import { loadManuscript, savePaper, saveVenue } from '../src/db/manuscript'
import { wr_Claims } from '../src/db/schema'
import { writeSection } from '../src/db/sections'
import { type DraftBlock, docFromBlocks } from '../src/doc'
import { claimsCheck, createFinalChecksJob, latestFinalChecks } from '../src/jobs/finalChecks'
import { VENUE_PRESETS, type VenueProfile } from '../src/venues'
import { setup } from './setup'

/** Two checker models; each answers its own list of "which sentences need a source". */
const checkers = (...answers: string[][]): ModelRegistry => {
  const built = answers.map((script, i) => ({
    ref: { providerId: `p${i}`, modelId: `m${i}` },
    model: createFakeModel(script),
  }))
  return { forAgent: (_id: AgentId) => built }
}
const needs = (...n: number[]) => JSON.stringify({ needsSource: n })
const NONE = needs()

/** A section whose text the researcher has accepted, unless `ai` is set. */
const section = (title: string, blocks: DraftBlock[], ai = false) => {
  const doc = JSON.parse(JSON.stringify(docFromBlocks(blocks)), (key, value) =>
    !ai && key === 'marks' ? undefined : value,
  )
  return { title, doc }
}
const text = (t: string): DraftBlock => ({ kind: 'text', text: t })
const claim = (id: string, t: string, passageIds: string[]): DraftBlock => ({
  kind: 'claim',
  claimId: id,
  text: t,
  passageIds,
  runIds: [],
})
const check = (
  sections: ReturnType<typeof section>[],
  models: ModelRegistry,
  accepted = new Map<string, string>(),
) => proseCheck({ sections, models, accepted, runs: async () => [] })

describe('the check on text outside claims', () => {
  it('asks about up to three batches at once, so that slow models finish within the job limit', async () => {
    let now = 0
    let most = 0
    const slow = checkers([NONE, NONE, NONE, NONE, needs(1)], [NONE, NONE, NONE, NONE, NONE])
    const first = slow.forAgent('claimChecker')[0]?.model as unknown as {
      doGenerate: (o: unknown) => Promise<unknown>
    }
    const answer = first.doGenerate.bind(first)
    first.doGenerate = async (o) => {
      now++
      most = Math.max(most, now)
      const reply = await answer(o)
      await new Promise((r) => setTimeout(r, 20))
      now--
      return reply
    }
    const titles = ['One', 'Two', 'Three', 'Four', 'Five']
    const result = await check(
      titles.map((t) => section(t, [text(`We ask about ${t}.`)])),
      slow,
    )
    expect(most).toBe(3)
    expect(result.open?.map((o) => o.text)).toEqual([expect.stringMatching(/^Five: /)])
    expect(createFinalChecksJob().limits?.maxMs).toBeGreaterThanOrEqual(2 * 60 * 60_000)
  })

  it('asks about at most 20 sentences at a time, so that a slow model can answer', async () => {
    const many = Array.from({ length: 45 }, (_, i) => `We ask about case ${'x'.repeat(i + 1)}.`)
    // The last call of each model flags its fifth sentence: the 45th of the section.
    const script = [NONE, NONE, needs(5)]
    const result = await check(
      [section('Introduction', [text(many.join(' '))])],
      checkers(script, script),
    )
    expect(result.open?.map((o) => o.text)).toEqual([expect.stringContaining(`${'x'.repeat(45)}.`)])
  })

  it('fails a statement of fact that one of the two models says needs a source', async () => {
    const result = await check(
      [
        section('Introduction', [
          text('This paper asks whether qubits can mine. Quantum miners beat every ASIC on Earth.'),
        ]),
      ],
      checkers([NONE], [needs(2)]),
    )
    expect(result.ok).toBe(false)
    expect(result.open?.map((o) => o.text)).toEqual([
      expect.stringMatching(/^Introduction: "Quantum miners beat every ASIC on Earth\."/),
    ])
  })

  it('passes connecting text that both models say needs no source', async () => {
    const result = await check(
      [section('Introduction', [text('This paper asks whether qubits can mine.')])],
      checkers([NONE], [NONE]),
    )
    expect(result).toMatchObject({ check: 'prose', ok: true, items: [], open: [] })
  })

  it('fails a number or a quotation without a source, whatever the models say', async () => {
    const result = await check(
      [
        section('Results', [
          text('Our method is 94% accurate.'),
          text('One author wrote "the hash rate of a qubit is simply enormous" about it.'),
          text('Section 3 describes the method and Table 2 the data.'),
        ]),
      ],
      checkers([NONE], [NONE]),
    )
    expect(result.open).toHaveLength(2)
    expect(result.open?.[0]?.text).toMatch(/94%/)
    expect(result.open?.[1]?.text).toMatch(/quotes/)
  })

  it('does not read claims again, as they have their own checks', async () => {
    const result = await check(
      [section('Method', [claim('c1', 'Prior work reports 94% accuracy.', ['pas_1'])])],
      checkers([], []),
    )
    expect(result.ok).toBe(true)
  })

  it('fails while AI text is not accepted, and that cannot be signed away', async () => {
    const result = await check(
      [section('Introduction', [text('We look at miners.')], true)],
      checkers([NONE], [NONE]),
    )
    expect(result.ok).toBe(false)
    expect(result.items[0]).toMatch(/Introduction: 1 piece of AI-drafted text/)
    expect(result.open).toEqual([])
  })

  it('never passes a sentence that the models could not read', async () => {
    const broken = await check(
      [section('Introduction', [text('Quantum miners beat every ASIC on Earth.')])],
      checkers(['not json', 'not json', 'not json', 'not json'], [NONE]),
    )
    expect(broken.ok).toBe(false)
    expect(broken.open).toHaveLength(1)
    const missing = await check(
      [section('Introduction', [text('Quantum miners beat every ASIC on Earth.')])],
      checkers(),
    )
    expect(missing.ok).toBe(false)
    expect(missing.detail).toMatch(/two models/)
  })

  it('passes a sentence the researcher accepted, until the sentence changes', async () => {
    const before = section('Introduction', [text('Our method is 94% accurate.')])
    const first = await check([before], checkers([NONE], [NONE]))
    const key = first.open?.[0]?.key as string
    const accepted = new Map([[key, 'Measured by hand']])
    expect((await check([before], checkers([NONE], [NONE]), accepted)).ok).toBe(true)
    const after = section('Introduction', [text('Our method is 95% accurate.')])
    expect((await check([after], checkers([NONE], [NONE]), accepted)).ok).toBe(false)
  })
})

describe('the claim check', () => {
  it('does not pass a paper with no claims', () => {
    const result = claimsCheck([])
    expect(result.ok).toBe(false)
    expect(result.items[0]).toMatch(/no claims/)
  })
})

const [p1] = fixtures.passages
const CLAIM = 'clm_00000000-0000-4000-8000-000000000001' as never
const claimText = 'Prior work relies on self-attention.'

function seed(db: Parameters<typeof writeSection>[0], status: 'unsure' | 'failed' | 'supported') {
  saveVenue(db, {
    ...(VENUE_PRESETS.generic as VenueProfile),
    name: 'Test venue',
    requiredSections: ['Introduction'],
    doubleBlind: false,
  })
  savePaper(db, { title: 'Miners and qubits', authors: ['Ada Lovelace'] })
  const ids = { passageIds: [p1?.id as PassageId], runIds: [] }
  writeSection(db, {
    title: 'Introduction',
    order: 1,
    doc: section('', [
      text('We study how models are built.'),
      claim(CLAIM, claimText, ids.passageIds),
    ]).doc,
    claims: [{ id: CLAIM, text: claimText, ...ids }],
  })
  db.update(wr_Claims).set({ status }).run()
}

const crossref = (async () =>
  new Response(
    JSON.stringify({
      message: { title: ['Attention Is All You Need'], issued: { 'date-parts': [[2017]] } },
    }),
  )) as unknown as typeof fetch

const run = async (status: 'unsure' | 'failed' | 'supported') => {
  const job = createFinalChecksJob({ doi: { fetch: crossref, gapMs: 0 } })
  const app = setup({ jobs: [job], models: checkers([NONE, NONE], [NONE, NONE]) })
  seed(app.project.db, status)
  app.runner.enqueue('writing', 'writing.finalChecks', {})
  await app.runner.tick()
  return app
}
const claimResult = (db: Parameters<typeof latestFinalChecks>[0]) =>
  latestFinalChecks(db)?.results.find((r) => r.check === 'claim')

describe('accepting what the models could not settle', () => {
  it('lets the researcher accept an unsure claim with a reason, and says so in the AI statement', async () => {
    const { project, queries } = await run('unsure')
    const open = claimResult(project.db)?.open
    expect(open).toHaveLength(1)
    expect(latestFinalChecks(project.db)?.ok).toBe(false)

    await queries.call('writing', 'finalChecks.accept', {
      check: 'claim',
      key: open?.[0]?.key,
      reason: 'Section 3 of the paper says this directly.',
    })

    expect(latestFinalChecks(project.db)).toMatchObject({ ok: true, stale: false })
    const entry = listAudit(project.db).find((e) => e.action === 'final_checks.accepted')
    expect(entry).toMatchObject({
      actor: 'researcher',
      detail: { check: 'claim', reason: 'Section 3 of the paper says this directly.' },
    })
    const statement = loadManuscript(project.db).find((s) => s.title === 'AI-use statement')
    expect(statement?.text).toMatch(/1 claim.*did not both confirm.*checked/)
  })

  it('needs a real reason, and only for something the newest checks left open', async () => {
    const { project, queries } = await run('unsure')
    const key = claimResult(project.db)?.open?.[0]?.key
    const accept = (input: object) => queries.call('writing', 'finalChecks.accept', input)
    await expect(accept({ check: 'claim', key, reason: ' ok ' })).rejects.toThrow()
    await expect(
      accept({ check: 'claim', key: 'made-up', reason: 'I checked this one myself.' }),
    ).rejects.toThrow(/not open/)
    expect(latestFinalChecks(project.db)?.ok).toBe(false)
  })

  it('never lets a failed claim be accepted', async () => {
    const { project } = await run('failed')
    expect(claimResult(project.db)).toMatchObject({ ok: false, open: [] })
    expect(claimResult(project.db)?.items).toHaveLength(1)
  })
})
