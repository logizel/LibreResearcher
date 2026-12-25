import {
  type Claim,
  type ClaimId,
  ClaimIdSchema,
  type ModelRef,
  type ModelRegistry,
  newId,
  type PassageId,
  type RunId,
  type SectionId,
  SectionIdSchema,
} from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { createModelRegistry, MissingKeyError, UnassignedAgentError } from '@libre/core'
import type { LanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { buildClaimCheckPrompt, runClaimChecker } from '../src/checks/claimChecker'
import { runAsPassage } from '../src/checks/sources'
import { verifyAndPersistClaim } from '../src/checks/verifyClaim'
import { shortCite } from '../src/cite'
import { wr_CheckResults, wr_Claims, wr_Sections } from '../src/db/schema'
import { setup } from './setup'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const finishReason = { unified: 'stop', raw: 'stop' } as const

const OA_REF: ModelRef = { providerId: 'oa', modelId: 'gpt-4o' }
const AN_REF: ModelRef = { providerId: 'an', modelId: 'claude-3-5-sonnet' }

function jsonModel(
  ref: ModelRef,
  payload: unknown,
  onCall?: (promptText: string) => void,
): LanguageModel {
  return new MockLanguageModelV4({
    provider: ref.providerId,
    modelId: ref.modelId,
    doGenerate: async (opts) => {
      onCall?.(JSON.stringify(opts.prompt))
      return {
        content: [
          {
            type: 'text',
            text: typeof payload === 'string' ? payload : JSON.stringify(payload),
          },
        ],
        finishReason,
        usage,
        warnings: [],
      }
    },
  })
}

function failingModel(ref: ModelRef, error: Error): LanguageModel {
  return new MockLanguageModelV4({
    provider: ref.providerId,
    modelId: ref.modelId,
    doGenerate: async () => {
      throw error
    },
  })
}

function twoFamilyRegistry(entries: { ref: ModelRef; model: LanguageModel }[]): ModelRegistry {
  return {
    forAgent: (agentId) => {
      if (agentId !== 'claimChecker') throw new UnassignedAgentError(agentId)
      return entries
    },
  }
}

function makeClaim(overrides: Partial<Claim> = {}): Claim {
  return {
    id: ClaimIdSchema.parse(newId('clm')),
    sectionId: SectionIdSchema.parse(newId('sec')),
    text: 'The big Transformer achieves 28.4 BLEU on WMT 2014.',
    passageIds: [fixtures.passages[1].id],
    runIds: [],
    status: 'unchecked',
    ...overrides,
  }
}

function seedSectionAndClaim(
  db: BetterSQLite3Database,
  overrides: {
    text?: string
    passageIds?: PassageId[]
    runIds?: RunId[]
    status?: Claim['status']
  } = {},
): { sectionId: SectionId; claimId: ClaimId } {
  const now = 1_700_000_000_000
  const sectionId = SectionIdSchema.parse(newId('sec'))
  const claimId = ClaimIdSchema.parse(newId('clm'))

  db.insert(wr_Sections)
    .values({ id: sectionId, title: 'Results', order: 1, createdAt: now, updatedAt: now })
    .run()

  db.insert(wr_Claims)
    .values({
      id: claimId,
      sectionId,
      text: overrides.text ?? 'The big Transformer achieves 28.4 BLEU on WMT 2014.',
      passageIds: overrides.passageIds ?? [fixtures.passages[1].id],
      runIds: overrides.runIds ?? [],
      status: overrides.status ?? 'unchecked',
      createdAt: now,
      updatedAt: now,
    })
    .run()

  return { sectionId, claimId }
}

describe('conditions a claim leaves out', () => {
  // From the grokking run: the source says "without explicit regularization", the paper dropped it,
  // and the same sentence passed four times and failed twice.
  const slingshot = {
    ...fixtures.passages[1],
    text: 'Without explicit regularization, grokking almost exclusively happens at the onset of Slingshots.',
  }
  const claim = makeClaim({
    text: 'Grokking almost exclusively happens at the onset of Slingshots.',
  })
  const run = (first: unknown, second: unknown, c = claim) =>
    runClaimChecker({
      claim: c,
      passages: [slingshot],
      models: twoFamilyRegistry([
        { ref: OA_REF, model: jsonModel(OA_REF, first) },
        { ref: AN_REF, model: jsonModel(AN_REF, second) },
      ]),
    })
  const dropped = {
    supports: true,
    rationale: 'The passage says so.',
    missingConditions: ['Without explicit regularization'],
  }

  it('fails a claim when the models name a condition of the source that it leaves out', async () => {
    const outcome = await run(dropped, dropped)
    expect(outcome.verdictStatus).toBe('failed')
    expect(outcome.output.result.detail).toContain('Without explicit regularization')
    expect(outcome.output.verdicts[0]).toMatchObject({ supports: false })
  })

  it('is unsure, and says which condition, when only one model sees it', async () => {
    const outcome = await run(dropped, {
      supports: true,
      rationale: 'Fine.',
      missingConditions: [],
    })
    expect(outcome.verdictStatus).toBe('unsure')
    expect(outcome.output.result.detail).toContain('Without explicit regularization')
  })

  it('ignores a condition the source does not state, or that the claim does state', async () => {
    const invented = { ...dropped, missingConditions: ['only with the Adam optimizer'] }
    expect((await run(invented, invented)).verdictStatus).toBe('supported')
    const honest = makeClaim({
      text: 'Without explicit regularization, grokking happens at the onset of Slingshots.',
    })
    expect((await run(dropped, dropped, honest)).verdictStatus).toBe('supported')
  })

  it('gives the same sentence with the same sources the same verdict, and asks once', async () => {
    const { project } = setup()
    const text = 'Attention reaches 28.4 BLEU.'
    const a = seedSectionAndClaim(project.db, { text })
    const b = seedSectionAndClaim(project.db, { text: 'attention reaches 28.4 BLEU' })
    const c = seedSectionAndClaim(project.db, { text })
    const calls: string[] = []
    const yes = { supports: true, rationale: 'Yes.' }
    const models = twoFamilyRegistry([
      { ref: OA_REF, model: jsonModel(OA_REF, yes, (p) => calls.push(p)) },
      { ref: AN_REF, model: jsonModel(AN_REF, yes) },
    ])
    const ports = createFakePorts()
    const check = (id: ClaimId) => verifyAndPersistClaim(project.db, ports, id, { models })
    // Two at the same time, as the job runner does, and one later.
    const results = await Promise.all([check(a.claimId), check(b.claimId)])
    results.push(await check(c.claimId))
    expect(results.map((r) => r.status)).toEqual(['supported', 'supported', 'supported'])
    expect(calls).toHaveLength(1)
    // Checking a claim again on purpose asks the models again.
    await check(a.claimId)
    expect(calls).toHaveLength(2)
  })
})

describe('runClaimChecker', () => {
  it('marks supported when both configured models support the claim and attaches actual ModelRefs', async () => {
    const claim = makeClaim()
    const step = vi.fn()
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Passage confirms 28.4 BLEU.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Direct match in results.' }),
      },
    ])

    const outcome = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models,
      step,
    })

    expect(step).toHaveBeenCalledTimes(2)
    expect(outcome.verdictStatus).toBe('supported')
    expect(outcome.needsSettings).toBe(false)
    expect(outcome.output.result).toMatchObject({
      claimId: claim.id,
      check: 'claim',
      ok: true,
    })
    expect(outcome.output.verdicts).toEqual([
      { model: OA_REF, supports: true, rationale: 'Passage confirms 28.4 BLEU.' },
      { model: AN_REF, supports: true, rationale: 'Direct match in results.' },
    ])
  })

  it('marks failed when both configured models reject the claim', async () => {
    const claim = makeClaim()
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: false, rationale: 'Number does not match.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: false, rationale: 'Unsupported by passage.' }),
      },
    ])

    const outcome = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models,
    })

    expect(outcome.verdictStatus).toBe('failed')
    expect(outcome.output.result.ok).toBe(false)
    expect(outcome.output.verdicts).toHaveLength(2)
  })

  it('marks unsure when the two models disagree', async () => {
    const claim = makeClaim()
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Supported.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: false, rationale: 'Missing detail.' }),
      },
    ])

    const outcome = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models,
    })

    expect(outcome.verdictStatus).toBe('unsure')
    expect(outcome.output.result.ok).toBe(false)
    expect(outcome.output.verdicts).toEqual([
      { model: OA_REF, supports: true, rationale: 'Supported.' },
      { model: AN_REF, supports: false, rationale: 'Missing detail.' },
    ])
  })

  it('returns unsure with needsSettings on UnassignedAgentError and MissingKeyError', async () => {
    const claim = makeClaim()
    const unassigned = createModelRegistry({
      settings: { providers: [], assignments: [] },
      getKey: () => null,
    })

    const out1 = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models: unassigned,
    })
    expect(out1.verdictStatus).toBe('unsure')
    expect(out1.needsSettings).toBe(true)

    const missingKeyRegistry: ModelRegistry = {
      forAgent: () => {
        throw new MissingKeyError('an')
      },
    }
    const out2 = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models: missingKeyRegistry,
    })
    expect(out2.verdictStatus).toBe('unsure')
    expect(out2.needsSettings).toBe(true)
    expect(out2.output.result.detail).toContain('an')
  })

  it('accepts a clear verdict written as a word', async () => {
    const models = twoFamilyRegistry([
      { ref: OA_REF, model: jsonModel(OA_REF, { supports: 'Yes', rationale: 'Passage says so.' }) },
      { ref: AN_REF, model: jsonModel(AN_REF, { supports: true, rationale: 'Valid verdict.' }) },
    ])
    const outcome = await runClaimChecker({
      claim: makeClaim(),
      passages: [fixtures.passages[1]],
      models,
    })
    expect(outcome.verdictStatus).toBe('supported')
  })

  it('returns unsure on invalid structured output', async () => {
    const claim = makeClaim()
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: 'perhaps', rationale: 'It may.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Valid verdict.' }),
      },
    ])

    const outcome = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models,
    })

    expect(outcome.verdictStatus).toBe('unsure')
    expect(outcome.output.result.ok).toBe(false)
    expect(outcome.output.verdicts).toEqual([
      { model: AN_REF, supports: true, rationale: 'Valid verdict.' },
    ])
  })

  it('asks again when a checker gives no reason for its verdict', async () => {
    let calls = 0
    const forgetful = new MockLanguageModelV4({
      provider: OA_REF.providerId,
      modelId: OA_REF.modelId,
      doGenerate: async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ supports: true, rationale: ++calls === 1 ? '' : 'Passage 2.' }),
          },
        ],
        finishReason,
        usage,
        warnings: [],
      }),
    })
    const outcome = await runClaimChecker({
      claim: makeClaim(),
      passages: [fixtures.passages[1]],
      models: twoFamilyRegistry([
        { ref: OA_REF, model: forgetful },
        { ref: AN_REF, model: jsonModel(AN_REF, { supports: true, rationale: 'Valid.' }) },
      ]),
    })
    expect(outcome.verdictStatus).toBe('supported')
    expect(calls).toBe(2)
  })

  it('returns unsure on fake response and never marks fake models supported', async () => {
    const claim = makeClaim()
    const fakeRegistry = createModelRegistry({
      settings: { providers: [], assignments: [] },
      getKey: () => null,
      fake: true,
    })

    const outcome = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models: fakeRegistry,
    })

    expect(outcome.verdictStatus).toBe('unsure')
    expect(outcome.output.result.ok).toBe(false)

    // Even if fake models return JSON, fake provider must never yield supported.
    const scriptedFakeRegistry = createModelRegistry({
      settings: { providers: [], assignments: [] },
      getKey: () => null,
      fake: true,
      fakeScript: [
        JSON.stringify({ supports: true, rationale: 'Fake 1' }),
        JSON.stringify({ supports: true, rationale: 'Fake 2' }),
      ],
    })
    const scriptedOut = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models: scriptedFakeRegistry,
    })
    expect(scriptedOut.verdictStatus).toBe('unsure')
    expect(scriptedOut.needsSettings).toBe(true)
  })

  it('returns unsure and preserves the successful verdict when one model fails', async () => {
    const claim = makeClaim()
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Supported by passage 2.' }),
      },
      {
        ref: AN_REF,
        model: failingModel(AN_REF, new Error('Provider error 500')),
      },
    ])

    const outcome = await runClaimChecker({
      claim,
      passages: [fixtures.passages[1]],
      models,
    })

    expect(outcome.verdictStatus).toBe('unsure')
    expect(outcome.output.result.ok).toBe(false)
    expect(outcome.output.verdicts).toEqual([
      { model: OA_REF, supports: true, rationale: 'Supported by passage 2.' },
    ])
    expect(outcome.errors[0]).toContain('Provider error 500')
  })

  it('rethrows caller abort signal instead of converting cancellation to unsure', async () => {
    const claim = makeClaim()
    const controller = new AbortController()
    const abortError = new Error('Job cancelled by user')

    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: new MockLanguageModelV4({
          provider: OA_REF.providerId,
          modelId: OA_REF.modelId,
          doGenerate: async ({ abortSignal }) => {
            controller.abort(abortError)
            throw abortSignal?.reason ?? abortError
          },
        }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Ok' }),
      },
    ])

    await expect(
      runClaimChecker({
        claim,
        passages: [fixtures.passages[1]],
        models,
        signal: controller.signal,
      }),
    ).rejects.toThrow('Job cancelled by user')
  })

  it('excludes hidden passages from prompts and delimits untrusted passage text', async () => {
    const visible = fixtures.passages[1]
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    if (!hidden) throw new Error('expected hidden passage fixture')
    const claim = makeClaim({ passageIds: [visible.id, hidden.id] })

    const promptText = buildClaimCheckPrompt(claim, [visible, hidden])
    expect(promptText).toContain(visible.text)
    expect(promptText).not.toContain(hidden.text)
    expect(promptText).not.toContain(hidden.id)
    expect(promptText).toContain('BEGIN UNTRUSTED SOURCE PASSAGES')

    const seenPrompts: string[] = []
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Ok' }, (p) => seenPrompts.push(p)),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Ok' }, (p) => seenPrompts.push(p)),
      },
    ])

    await runClaimChecker({ claim, passages: [visible, hidden], models })
    expect(seenPrompts).toHaveLength(2)
    for (const p of seenPrompts) {
      expect(p).toContain(visible.text)
      expect(p).not.toContain(hidden.text)
    }
  })
})

describe('verifyAndPersistClaim', () => {
  it('persists supported status, preserves quote/numbers results, and stores both verdicts', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { sectionId, claimId } = seedSectionAndClaim(project.db, {
      text: 'The paper reports "achieves 28.4 BLEU" on WMT 2014.',
      passageIds: [fixtures.passages[1].id],
    })
    const step = vi.fn()
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Confirmed 28.4 BLEU.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Matches passage 2.' }),
      },
    ])

    const checkedAt = 1_700_001_000_000
    const res = await verifyAndPersistClaim(project.db, ports, claimId, {
      models,
      step,
      now: () => checkedAt,
    })

    expect(step).toHaveBeenCalledTimes(2)
    expect(res.status).toBe('supported')
    expect(res.claim.status).toBe('supported')

    const storedClaim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(storedClaim?.status).toBe('supported')
    expect(storedClaim?.updatedAt).toBe(checkedAt)

    const rows = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.claimId, claimId))
      .all()
    expect(rows).toHaveLength(3)

    const byCheck = new Map(rows.map((r) => [r.check, r]))
    expect(byCheck.get('claim')).toMatchObject({
      id: `${claimId}:claim`,
      sectionId,
      ok: true,
      checkedAt,
      verdicts: [
        { model: OA_REF, supports: true, rationale: 'Confirmed 28.4 BLEU.' },
        { model: AN_REF, supports: true, rationale: 'Matches passage 2.' },
      ],
    })
    expect(byCheck.get('quote')).toMatchObject({
      id: `${claimId}:quote`,
      ok: true,
      verdicts: null,
      checkedAt,
    })
    expect(byCheck.get('numbers')).toMatchObject({
      id: `${claimId}:numbers`,
      ok: true,
      verdicts: null,
      checkedAt,
    })
  })

  it('deterministic failure overrides AI support', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'The paper claims "achieves 28.4 BLEU" and an untraced 99.5 score.',
      passageIds: [fixtures.passages[1].id],
    })
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Supports.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Supports.' }),
      },
    ])

    const res = await verifyAndPersistClaim(project.db, ports, claimId, { models })

    expect(res.status).toBe('failed')
    const storedClaim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(storedClaim?.status).toBe('failed')

    const numbersRow = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.id, `${claimId}:numbers`))
      .get()
    expect(numbersRow?.ok).toBe(false)

    const claimRow = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.id, `${claimId}:claim`))
      .get()
    expect(claimRow?.ok).toBe(true)
    expect(claimRow?.verdicts).toHaveLength(2)
  })

  it('skips AI calls when citation resolution fails', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const missingPassage = 'pas_00000000-0000-4000-8000-999999999999' as PassageId
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'Claim citing missing passage.',
      passageIds: [missingPassage],
    })
    const forAgentSpy = vi.fn(() => {
      throw new Error('should not be called')
    })
    const models: ModelRegistry = { forAgent: forAgentSpy }

    const res = await verifyAndPersistClaim(project.db, ports, claimId, { models })

    expect(forAgentSpy).not.toHaveBeenCalled()
    expect(res.ai).toBeNull()
    expect(res.status).toBe('failed')

    const claimRow = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.id, `${claimId}:claim`))
      .get()
    expect(claimRow?.ok).toBe(false)
    expect(claimRow?.verdicts).toBeNull()
  })

  it('tells the checkers which paper a passage is from', async () => {
    // "Singavarapu (2025) trained 155 networks" was unsure: the passage did not name its author.
    const { project } = setup()
    const passage = fixtures.passages[1]
    const paper = fixtures.papers.find((p) => p.id === passage.paperId)
    if (!paper) throw new Error('no paper')
    const { claimId } = seedSectionAndClaim(project.db, { passageIds: [passage.id] })
    const prompts: string[] = []
    const says = { supports: true, rationale: 'It says so.' }
    await verifyAndPersistClaim(project.db, createFakePorts(), claimId, {
      models: twoFamilyRegistry([
        { ref: OA_REF, model: jsonModel(OA_REF, says, (p) => prompts.push(p)) },
        { ref: AN_REF, model: jsonModel(AN_REF, says) },
      ]),
    })
    expect(prompts[0]).toContain(shortCite(paper))
    expect(prompts[0]).toContain(paper.title)
  })

  it('shows the setup that several cited runs share only once', async () => {
    // Three copies of the scripts made the request larger than a free plan takes.
    const { project } = setup()
    const setupText = { summary: 'Question: does noise matter?', scripts: 'p = 59' }
    const runs = [1, 2, 3].map((n) => ({
      ...(fixtures.runs[0] as (typeof fixtures.runs)[0]),
      id: `run_00000000-0000-4000-8000-00000000000${n}` as (typeof fixtures.runs)[0]['id'],
      setupId: n === 3 ? 'other' : 'shared',
      setup: setupText,
    }))
    const ports = createFakePorts()
    ports.runs.getRun = async (id) => runs.find((r) => r.id === id) ?? null
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'Noise matters.',
      passageIds: [],
      runIds: runs.map((r) => r.id),
    })
    const prompts: string[] = []
    const says = { supports: true, rationale: 'The runs say so.' }
    await verifyAndPersistClaim(project.db, ports, claimId, {
      models: twoFamilyRegistry([
        { ref: OA_REF, model: jsonModel(OA_REF, says, (p) => prompts.push(p)) },
        { ref: AN_REF, model: jsonModel(AN_REF, says) },
      ]),
    })
    // Once for each setup: the shared one and the other one.
    expect(prompts[0]?.split('p = 59')).toHaveLength(3)
  })

  it('checks a run-only claim against the run, with both models', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const run = fixtures.runs[0]

    // No checker models: the numbers still pass, but nobody read the wording.
    const none: ModelRegistry = { forAgent: vi.fn(() => []) }
    const { claimId: okRunClaim } = seedSectionAndClaim(project.db, {
      text: 'Run achieved 28.9 BLEU.',
      passageIds: [],
      runIds: [run.id],
    })
    const res1 = await verifyAndPersistClaim(project.db, ports, okRunClaim, { models: none })
    expect(res1.status).toBe('unsure')

    // A made-up number fails before any model reads it.
    const { claimId: badRunClaim } = seedSectionAndClaim(project.db, {
      text: 'Run achieved 99.5 BLEU.',
      passageIds: [],
      runIds: [run.id],
    })
    const res2 = await verifyAndPersistClaim(project.db, ports, badRunClaim, { models: none })
    expect(res2.status).toBe('failed')

    // Both models read the run and agree.
    const supports = { supports: true, rationale: 'The run reports it.' }
    const models = twoFamilyRegistry([
      { ref: OA_REF, model: jsonModel(OA_REF, supports) },
      { ref: AN_REF, model: jsonModel(AN_REF, supports) },
    ])
    const res3 = await verifyAndPersistClaim(project.db, ports, okRunClaim, { models })
    expect(res3.status).toBe('supported')
    expect(runAsPassage(run).text).toContain('28.9')
    // The loop compares scores and decides. The researcher does not, so the text must not say so.
    expect(runAsPassage(run).text).not.toMatch(/researcher/i)
  })

  it('tells the claim checkers what the seeds showed, and what they did not', async () => {
    const base = fixtures.runs[0] as (typeof fixtures.runs)[0]
    const measured = {
      ...base,
      metrics: { accuracy: 0.9787 },
      samples: { accuracy: [0.9894, 0.9734, 0.984, 0.9681, 0.9787] },
      kept: false,
    }
    const text = runAsPassage(measured).text
    // The spread is shown, so a model cannot read a mean as a precise result.
    expect(text).toContain('5 seeds')
    expect(text).toMatch(/0\.979 ± 0\.00/)
    // And the loop's own verdict: this change was not an improvement.
    expect(text).toMatch(/discarded/)

    // A run measured once must say so rather than imply a spread it never measured.
    const once = runAsPassage({ ...base, metrics: { accuracy: 0.98 }, samples: undefined })
    expect(once.text).toContain('measured once')
    expect(once.text).not.toContain('seeds')
  })

  it('shows the claim checkers a comparison as one condition and its tested difference', () => {
    const text = runAsPassage({
      ...(fixtures.runs[0] as (typeof fixtures.runs)[0]),
      condition: 'Adam (lr=0.03)',
      purpose: 'result',
      verdict: 'Compared with SGD (lr=3): the difference of -15 is within the spread.',
    }).text
    expect(text).toContain('Adam (lr=0.03)')
    expect(text).toContain('within the spread')
    expect(text).not.toMatch(/kept|discarded/)
  })

  it('shows the claim checkers how the experiment was set up', () => {
    const text = runAsPassage({
      ...(fixtures.runs[0] as (typeof fixtures.runs)[0]),
      setup: { summary: 'Question: does noise matter?', scripts: 'p = 59' },
    }).text
    expect(text).toContain('Question: does noise matter?')
    expect(text).toContain('p = 59')
  })

  it('tells the claim checkers when a mean holds seeds that never got there', () => {
    const text = runAsPassage({
      ...(fixtures.runs[0] as (typeof fixtures.runs)[0]),
      condition: 'noise 0.05',
      metrics: { grok_step: 7950, max_steps: 10_000 },
      samples: { grok_step: [5900, 10_000], max_steps: [10_000, 10_000] },
    }).text
    expect(text).toContain('grok_step stopped at the limit (10000) on 1 of 2 seeds')
  })

  it('updates existing rows idempotently on rerun and recovers after fixing claim', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'The paper reports "achieves 28.4 BLEU" with untraced 99.5.',
      passageIds: [fixtures.passages[1].id],
    })
    const models = twoFamilyRegistry([
      {
        ref: OA_REF,
        model: jsonModel(OA_REF, { supports: true, rationale: 'Supported.' }),
      },
      {
        ref: AN_REF,
        model: jsonModel(AN_REF, { supports: true, rationale: 'Supported.' }),
      },
    ])

    const first = await verifyAndPersistClaim(project.db, ports, claimId, {
      models,
      now: () => 1_700_002_000_000,
    })
    expect(first.status).toBe('failed')

    project.db
      .update(wr_Claims)
      .set({ text: 'The paper reports "achieves 28.4 BLEU" on WMT 2014.' })
      .where(eq(wr_Claims.id, claimId))
      .run()

    const second = await verifyAndPersistClaim(project.db, ports, claimId, {
      models,
      now: () => 1_700_003_000_000,
    })
    expect(second.status).toBe('supported')

    const rows = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.claimId, claimId))
      .all()
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.ok && r.checkedAt === 1_700_003_000_000)).toBe(true)
  })
})
