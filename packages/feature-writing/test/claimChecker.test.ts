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
import { verifyAndPersistClaim } from '../src/checks/verifyClaim'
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
        model: jsonModel(OA_REF, { supports: 'yes', rationale: '' }),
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

  it('does not run AI literature verification on run-only claims; the run numbers decide', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const forAgentSpy = vi.fn(() => [])
    const models: ModelRegistry = { forAgent: forAgentSpy }
    const runOnly = (text: string) =>
      seedSectionAndClaim(project.db, { text, passageIds: [], runIds: [fixtures.runs[0].id] })
        .claimId

    // Every number matches the cited run's metrics: the run proves the claim.
    const res1 = await verifyAndPersistClaim(
      project.db,
      ports,
      runOnly('Run achieved 28.9 BLEU.'),
      {
        models,
      },
    )
    expect(res1.status).toBe('supported')
    expect(res1.results[0]).toMatchObject({ check: 'claim', ok: true })

    // A number the run does not hold.
    const res2 = await verifyAndPersistClaim(
      project.db,
      ports,
      runOnly('Run achieved 99.5 BLEU.'),
      {
        models,
      },
    )
    expect(res2.status).toBe('failed')

    // No number at all: nothing for the run to prove.
    const res3 = await verifyAndPersistClaim(project.db, ports, runOnly('The run did well.'), {
      models,
    })
    expect(res3.status).toBe('unsure')

    // A traced number next to a placeholder still waits for the missing value.
    const res4 = await verifyAndPersistClaim(
      project.db,
      ports,
      runOnly('Run achieved 28.9 BLEU and [VALUE: verify] F1.'),
      { models },
    )
    expect(res4.status).toBe('unsure')

    expect(forAgentSpy).not.toHaveBeenCalled()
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
