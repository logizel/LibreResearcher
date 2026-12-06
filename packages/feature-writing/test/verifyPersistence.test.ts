import {
  type Claim,
  type ClaimId,
  ClaimIdSchema,
  newId,
  type PassageId,
  type RunId,
  type SectionId,
  SectionIdSchema,
} from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  verifyAndPersistClaimDeterministic,
  verifyClaimDeterministic,
} from '../src/checks/verifyDeterministic'
import { wr_CheckResults, wr_Claims, wr_Sections } from '../src/db/schema'
import { setup } from './setup'

function seedSectionAndClaim(
  db: BetterSQLite3Database,
  overrides: {
    text?: string
    passageIds?: PassageId[]
    runIds?: RunId[]
    status?: Claim['status']
  } = {},
): { sectionId: SectionId; claimId: ClaimId } {
  const createdAt = 1_700_000_000_000
  const sectionId = SectionIdSchema.parse(newId('sec'))
  const claimId = ClaimIdSchema.parse(newId('clm'))

  db.insert(wr_Sections)
    .values({
      id: sectionId,
      title: 'Results',
      order: 1,
      createdAt,
      updatedAt: createdAt,
    })
    .run()

  db.insert(wr_Claims)
    .values({
      id: claimId,
      sectionId,
      text: overrides.text ?? 'The model "achieves 28.4 BLEU" on WMT 2014.',
      passageIds: overrides.passageIds ?? [fixtures.passages[1].id],
      runIds: overrides.runIds ?? [fixtures.runs[0].id],
      status: overrides.status ?? 'unchecked',
      createdAt,
      updatedAt: createdAt,
    })
    .run()

  return { sectionId, claimId }
}

describe('verifyClaimDeterministic', () => {
  it('runs all three checks once and never promotes to supported', async () => {
    const ports = createFakePorts()
    const claim: Claim = {
      id: ClaimIdSchema.parse(newId('clm')),
      sectionId: SectionIdSchema.parse(newId('sec')),
      text: 'The model "achieves 28.4 BLEU" with run score 28.9.',
      passageIds: [fixtures.passages[1].id],
      runIds: [fixtures.runs[0].id],
      status: 'unchecked',
    }

    const outcome = await verifyClaimDeterministic(ports, claim)

    expect(outcome.results.map((r) => r.check)).toEqual(['claim', 'quote', 'numbers'])
    expect(outcome.results.every((r) => r.ok)).toBe(true)
    expect(outcome.nextStatus).toBe('unchecked')
    expect(outcome.untraced).toEqual([])
    expect(outcome.sanitizedText).toBe(claim.text)
  })
})

describe('verifyAndPersistClaimDeterministic', () => {
  it('persists all three check results with stable IDs and consistent timestamps, leaving status unchecked', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { sectionId, claimId } = seedSectionAndClaim(project.db, {
      text: 'The paper reports "achieves 28.4 BLEU" and our run reached 28.9.',
      status: 'supported',
    })
    const checkedAt = 1_700_000_111_000

    const persisted = await verifyAndPersistClaimDeterministic(project.db, ports, claimId, {
      now: () => checkedAt,
    })

    expect(persisted.nextStatus).toBe('unchecked')
    expect(persisted.claim.status).toBe('unchecked')
    expect(persisted.checkedAt).toBe(checkedAt)

    const storedClaim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(storedClaim?.status).toBe('unchecked')
    expect(storedClaim?.updatedAt).toBe(checkedAt)

    const storedResults = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.claimId, claimId))
      .all()
    expect(storedResults).toHaveLength(3)
    expect(storedResults.map((r) => r.id).sort()).toEqual([
      `${claimId}:claim`,
      `${claimId}:numbers`,
      `${claimId}:quote`,
    ])
    for (const row of storedResults) {
      expect(row.sectionId).toBe(sectionId)
      expect(row.ok).toBe(true)
      expect(row.verdicts).toBeNull()
      expect(row.checkedAt).toBe(checkedAt)
    }
  })

  it('marks claim failed when a cited passage is missing or hidden', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    if (!hidden) throw new Error('expected hidden passage fixture')
    const missingId = 'pas_00000000-0000-4000-8000-999999999999' as PassageId

    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'Plain claim without numbers or quotes.',
      passageIds: [hidden.id, missingId],
      runIds: [],
    })

    const persisted = await verifyAndPersistClaimDeterministic(project.db, ports, claimId, {
      now: () => 1_700_000_222_000,
    })

    expect(persisted.nextStatus).toBe('failed')
    const storedClaim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(storedClaim?.status).toBe('failed')

    const claimCheck = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.id, `${claimId}:claim`))
      .get()
    expect(claimCheck?.ok).toBe(false)
    expect(claimCheck?.detail).toContain(hidden.id)
    expect(claimCheck?.detail).toContain(missingId)
  })

  it('marks claim failed when quotation does not match character-for-character', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'The paper states "achieves 28.4 BLEU on WMT 2014".',
    })

    const persisted = await verifyAndPersistClaimDeterministic(project.db, ports, claimId)

    expect(persisted.nextStatus).toBe('failed')
    const quoteCheck = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.id, `${claimId}:quote`))
      .get()
    expect(quoteCheck?.ok).toBe(false)
  })

  it('marks claim failed when numbers are untraced and exposes sanitizedText', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'Our model improves BLEU from 28.4 to 99.5.',
    })

    const persisted = await verifyAndPersistClaimDeterministic(project.db, ports, claimId)

    expect(persisted.nextStatus).toBe('failed')
    expect(persisted.untraced).toEqual(['99.5'])
    expect(persisted.sanitizedText).toBe('Our model improves BLEU from 28.4 to [VALUE: verify].')

    const numbersCheck = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.id, `${claimId}:numbers`))
      .get()
    expect(numbersCheck?.ok).toBe(false)
    expect(numbersCheck?.detail).toContain('99.5')
  })

  it('updates existing check rows in place on repeated runs without creating duplicates', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { claimId } = seedSectionAndClaim(project.db)

    await verifyAndPersistClaimDeterministic(project.db, ports, claimId, {
      now: () => 1_700_000_300_000,
    })
    await verifyAndPersistClaimDeterministic(project.db, ports, claimId, {
      now: () => 1_700_000_400_000,
    })

    const rows = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.claimId, claimId))
      .all()
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row.checkedAt).toBe(1_700_000_400_000)
    }

    const storedClaim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(storedClaim?.updatedAt).toBe(1_700_000_400_000)
  })

  it('recovers a failed claim back to unchecked after its text or evidence is corrected', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const { claimId } = seedSectionAndClaim(project.db, {
      text: 'The model "achieves 28.4 BLEU" and reached 99.5.',
      passageIds: [fixtures.passages[1].id],
      runIds: [],
    })

    const first = await verifyAndPersistClaimDeterministic(project.db, ports, claimId, {
      now: () => 1_700_000_500_000,
    })
    expect(first.nextStatus).toBe('failed')

    // Fix claim text and cite the run that produced 28.9.
    project.db
      .update(wr_Claims)
      .set({
        text: 'The model "achieves 28.4 BLEU" and reached 28.9.',
        runIds: [fixtures.runs[0].id],
      })
      .where(eq(wr_Claims.id, claimId))
      .run()

    const second = await verifyAndPersistClaimDeterministic(project.db, ports, claimId, {
      now: () => 1_700_000_600_000,
    })
    expect(second.nextStatus).toBe('unchecked')

    const storedClaim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(storedClaim?.status).toBe('unchecked')
    expect(storedClaim?.updatedAt).toBe(1_700_000_600_000)

    const rows = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.claimId, claimId))
      .all()
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.ok && r.checkedAt === 1_700_000_600_000)).toBe(true)
  })

  it('throws cleanly for an unknown claim ID without writing any check results', async () => {
    const { project } = setup()
    const ports = createFakePorts()
    const missingClaimId = ClaimIdSchema.parse(newId('clm'))

    await expect(
      verifyAndPersistClaimDeterministic(project.db, ports, missingClaimId),
    ).rejects.toThrow(missingClaimId)

    expect(project.db.select().from(wr_CheckResults).all()).toEqual([])
  })
})
