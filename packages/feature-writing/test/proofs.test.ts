import type { AuditEntry, Claim, Proof, ProofId } from '@libre/contracts'
import { ClaimIdSchema, newId, SectionIdSchema } from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { createFakeModel } from '@libre/core'
import { MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { claimKey } from '../src/checks/prose'
import { proofAsPassage } from '../src/checks/sources'
import { evaluateClaim } from '../src/checks/verifyClaim'
import { verifyClaimDeterministic } from '../src/checks/verifyDeterministic'
import { loadManuscript, saveVenue } from '../src/db/manuscript'
import { wr_Claims } from '../src/db/schema'
import { writeSection } from '../src/db/sections'
import { docFromBlocks, docToMarkdown } from '../src/doc'
import { extractClaimsFromDoc } from '../src/editor/extensions'
import { manuscriptMarkdown } from '../src/jobs/export'
import { aiStatementText } from '../src/statements'
import { VENUE_PRESETS, type VenueProfile } from '../src/venues'
import { setup } from './setup'

const [proved, unproven] = fixtures.proofs as [Proof, Proof]

const claimOf = (over: Partial<Claim> = {}): Claim => ({
  id: ClaimIdSchema.parse(newId('clm')),
  sectionId: SectionIdSchema.parse(newId('sec')),
  text: 'Adding zero to a natural number changes nothing.',
  passageIds: [],
  runIds: [],
  proofIds: [proved.id],
  status: 'unchecked',
  ...over,
})

const verdict = (supports: boolean) => JSON.stringify({ supports, rationale: 'Because.' })
const checkers = (first: boolean, second: boolean) => ({
  forAgent: () => [
    { ref: { providerId: 'a', modelId: 'm1' }, model: createFakeModel([verdict(first)]) },
    { ref: { providerId: 'b', modelId: 'm2' }, model: createFakeModel([verdict(second)]) },
  ],
})

describe('a claim that cites a machine-checked theorem', () => {
  it('is supported when the kernel accepted the proof and both models agree on the wording', async () => {
    const out = await evaluateClaim(createFakePorts(), claimOf(), { models: checkers(true, true) })
    expect(out.status).toBe('supported')
  })

  it('is not supported when a model says the sentence is not what the theorem says', async () => {
    const out = await evaluateClaim(createFakePorts(), claimOf(), { models: checkers(true, false) })
    expect(out.status).not.toBe('supported')
  })

  it('fails without asking a model when Lean did not accept a proof', async () => {
    const claim = claimOf({ text: 'The equation has no solution.', proofIds: [unproven.id] })
    const out = await evaluateClaim(createFakePorts(), claim, { models: checkers(true, true) })
    expect(out.status).toBe('failed')
    expect(out.ai).toBeNull()
    expect(out.results[0].detail).toMatch(/not proved: hard/)
  })

  it('fails when the proof does not exist, or nothing can look it up', async () => {
    const gone = 'prf_00000000-0000-4000-8000-000000000099' as ProofId
    const missing = await verifyClaimDeterministic(createFakePorts(), claimOf({ proofIds: [gone] }))
    expect(missing.results[0]).toMatchObject({ ok: false })
    expect(missing.results[0].detail).toContain(gone)

    const { getProof: _, ...runs } = createFakePorts().runs
    const noPort = await verifyClaimDeterministic(createFakePorts({ runs }), claimOf())
    expect(noPort.nextStatus).toBe('failed')
  })

  it('traces its numbers to the statement, and no other number', async () => {
    const out = (text: string) => verifyClaimDeterministic(createFakePorts(), claimOf({ text }))
    expect((await out('Adding 0 changes nothing.')).untraced).toEqual([])
    expect((await out('Adding 7 changes nothing.')).untraced).toEqual(['7'])
  })

  it('shows the models the statement, and that only the wording is theirs to judge', () => {
    const passage = proofAsPassage(proved)
    expect(passage.text).toContain(proved.statement)
    expect(passage.text).toMatch(/kernel/)
    expect(passage.text).toMatch(/leaves out one of its conditions/)
  })
})

describe('saving a claim with a theorem', () => {
  it('keeps the proof ids, and checks the claim again when they change', () => {
    const { project } = setup()
    const id = ClaimIdSchema.parse(newId('clm'))
    const claim = { id, text: 'A claim.', passageIds: [], runIds: [] }
    const save = (
      sectionId: undefined | ReturnType<typeof writeSection>['sectionId'],
      proofIds?: ProofId[],
    ) =>
      writeSection(project.db, {
        sectionId,
        title: 'Theory',
        doc: { type: 'doc', content: [] },
        claims: [{ ...claim, ...(proofIds ? { proofIds } : {}) }],
      })
    const first = save(undefined, [proved.id])
    expect(loadManuscript(project.db)[0]?.claims[0]?.proofIds).toEqual([proved.id])

    project.db.update(wr_Claims).set({ status: 'supported' }).where(eq(wr_Claims.id, id)).run()
    expect(save(first.sectionId, [proved.id]).changedClaimIds).toEqual([])
    expect(save(first.sectionId).changedClaimIds).toEqual([id])
    expect(loadManuscript(project.db)[0]?.claims[0]).toMatchObject({
      proofIds: [],
      status: 'unchecked',
    })
  })

  it('reads the proof ids from the editor document', () => {
    const doc = docFromBlocks([
      {
        kind: 'claim',
        claimId: 'c1',
        text: 'X.',
        passageIds: [],
        runIds: [],
        proofIds: [proved.id],
      },
    ])
    expect(extractClaimsFromDoc(doc as never)[0]?.proofIds).toEqual([proved.id])
  })

  it('gives a claim a new name when its proofs change, and keeps the old name without proofs', () => {
    const claim = claimOf()
    const { proofIds: _, ...without } = claim
    expect(claimKey(claim)).not.toBe(claimKey(without))
    expect(claimKey({ ...claim, proofIds: [] })).toBe(claimKey(without))
  })
})

describe('drafting with theorems', () => {
  it('offers only proved theorems, and keeps the ones a claim cites', async () => {
    const section = JSON.stringify({
      blocks: [
        { kind: 'claim', text: 'Adding 0 changes nothing [PF1].', proofIds: ['PF1', 'PF2'] },
      ],
    })
    const prompts: string[] = []
    const answers = createFakeModel([section]) as MockLanguageModelV4
    const model = new MockLanguageModelV4({
      doGenerate: async (call) => {
        prompts.push(JSON.stringify(call.prompt))
        return answers.doGenerate(call)
      },
    })
    const { runner, project } = setup({
      models: {
        forAgent: () => [{ ref: { providerId: 'p', modelId: 'm' }, model }],
      },
    })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Theory'],
    })
    runner.enqueue('writing', 'writing.draft', { gapId: fixtures.gaps[0].id })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'writing.draft')?.error ?? null).toBeNull()

    expect(prompts[0]).toContain('add_zero_right')
    expect(prompts[0]).not.toContain('theorem hard')
    const [claim] = loadManuscript(project.db).flatMap((s) => s.claims)
    expect(claim?.proofIds).toEqual([proved.id])
    expect(claim?.text).toBe('Adding 0 changes nothing.')
  })
})

describe('the exported paper', () => {
  const section = (over: { text: string; proofIds: ProofId[] }) => {
    const claim = claimOf(over)
    const doc = docFromBlocks([
      { kind: 'claim', claimId: claim.id, ...claim, proofIds: over.proofIds },
    ])
    return {
      id: claim.sectionId,
      title: 'Theory',
      order: 1,
      version: 1,
      doc,
      text: claim.text,
      claims: [claim],
    }
  }

  it('points from the claim to the theorem, and prints statement, proof, versions and axioms', () => {
    const md = manuscriptMarkdown({
      title: 'T',
      sections: [section({ text: 'Adding zero changes nothing.', proofIds: [proved.id] })],
      citeKey: () => undefined,
      anonymous: false,
      proofs: [{ ...proved, axioms: ['propext'] }],
    })
    expect(md).toContain('Adding zero changes nothing (Theorem A1).')
    const appendix = md.slice(md.indexOf('# Machine-checked theorems'))
    expect(appendix).toContain(proved.statement)
    expect(appendix).toContain('by simp')
    expect(appendix).toContain('Lean 4.37.1')
    expect(appendix).toContain('Mathlib v4.37.1')
    expect(appendix).toContain('`propext`')
    expect(md.indexOf('# References')).toBeGreaterThan(md.indexOf('# Machine-checked theorems'))
  })

  it('has no such appendix without theorems', () => {
    const md = manuscriptMarkdown({
      title: 'T',
      sections: [section({ text: 'Plain.', proofIds: [] })],
      citeKey: () => undefined,
      anonymous: false,
    })
    expect(md).not.toContain('Machine-checked')
  })

  it('does not let code in a proof end the code block', () => {
    const md = manuscriptMarkdown({
      title: 'T',
      sections: [section({ text: 'X.', proofIds: [proved.id] })],
      citeKey: () => undefined,
      anonymous: false,
      proofs: [{ ...proved, proof: 'by\n  -- ```\n  simp' }],
    })
    expect(md).toContain('````\nby\n  -- ```\n  simp\n````')
  })

  it('cites papers and theorems together', () => {
    const doc = docFromBlocks([
      { kind: 'claim', claimId: 'c', text: 'X.', passageIds: ['p'], runIds: [], proofIds: ['q'] },
    ])
    expect(
      docToMarkdown(
        doc,
        () => 'k1',
        () => 'Theorem A1',
      ),
    ).toBe('X [@k1] (Theorem A1).')
  })
})

describe('the AI-use statement', () => {
  const attempt: AuditEntry = {
    id: 'a',
    ts: 1,
    actor: 'agent',
    module: 'experiments',
    action: 'proof.attempt',
    jobId: null,
    model: { providerId: 'p', modelId: 'model-z' },
    promptHash: null,
    detail: null,
  }
  const facts = { audit: [attempt], supported: 1, accepted: { claim: 0, prose: 0 }, aiTextLeft: 0 }

  it('says which model looked for proofs, and that Lean, not a model, checked them', () => {
    const text = aiStatementText({ ...facts, theorems: 2 })
    expect(text).toContain('searching for formal proofs (model-z)')
    expect(text).toMatch(/2 theorems.*kernel of the Lean proof assistant/)
  })

  it('says nothing about Lean when the paper cites no theorem', () => {
    expect(aiStatementText(facts)).not.toMatch(/Lean/)
  })
})
