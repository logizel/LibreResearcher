import {
  CheckResultSchema,
  ClaimIdSchema,
  ClaimSchema,
  ManuscriptSectionSchema,
  newId,
  SectionIdSchema,
  SectionVersionSchema,
} from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { wr_CheckResults, wr_Claims, wr_Sections, wr_SectionVersions } from '../src/db/schema'
import { setup } from './setup'

describe('writing database schema', () => {
  it('creates the writing tables via migrations', () => {
    const { project } = setup()
    const tables = project.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .pluck()
      .all() as string[]

    expect(tables).toEqual(
      expect.arrayContaining([
        'wr_sections',
        'wr_section_versions',
        'wr_claims',
        'wr_check_results',
        'wr_venue',
        'wr_reviews',
        'wr_final_checks',
        'wr_exports',
      ]),
    )
    expect(tables).not.toContain('wr_demo_items')
  })

  it('stores and reads sections, versions, claims, and check results conforming to contracts', () => {
    const { project } = setup()
    const now = 1_700_000_000_000
    const sectionId = SectionIdSchema.parse(newId('sec'))
    const claimId = ClaimIdSchema.parse(newId('clm'))
    const doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft text.' }] }],
    }

    project.db
      .insert(wr_Sections)
      .values({
        id: sectionId,
        title: 'Introduction',
        order: 1,
        gapId: fixtures.gaps[0].id,
        createdAt: now,
        updatedAt: now,
      })
      .run()

    project.db
      .insert(wr_SectionVersions)
      .values({
        id: `${sectionId}:v1`,
        sectionId,
        version: 1,
        doc,
        createdAt: now,
      })
      .run()

    project.db
      .insert(wr_Claims)
      .values({
        id: claimId,
        sectionId,
        text: 'Transformers achieve 28.4 BLEU on WMT14.',
        passageIds: [fixtures.passages[1].id],
        runIds: [fixtures.runs[0].id],
        proofIds: [fixtures.proofs[0].id],
        status: 'unchecked',
        createdAt: now,
        updatedAt: now,
      })
      .run()

    project.db
      .insert(wr_CheckResults)
      .values([
        {
          id: `${claimId}:claim`,
          claimId,
          sectionId,
          check: 'claim',
          ok: true,
          detail: 'Both models agree the passage supports the claim.',
          verdicts: [
            {
              model: { providerId: 'oa', modelId: 'gpt-4o' },
              supports: true,
              rationale: 'Matches 28.4 BLEU.',
            },
            {
              model: { providerId: 'an', modelId: 'claude-3-5-sonnet' },
              supports: true,
              rationale: 'Supported by passage.',
            },
          ],
          checkedAt: now,
        },
        {
          id: `${sectionId}:venue`,
          claimId: null,
          sectionId,
          check: 'venue',
          ok: true,
          detail: 'Section matches template.',
          verdicts: null,
          checkedAt: now,
        },
      ])
      .run()

    const section = project.db.select().from(wr_Sections).where(eq(wr_Sections.id, sectionId)).get()
    expect(ManuscriptSectionSchema.parse(section)).toEqual({
      id: sectionId,
      title: 'Introduction',
      order: 1,
    })

    const version = project.db
      .select()
      .from(wr_SectionVersions)
      .where(eq(wr_SectionVersions.sectionId, sectionId))
      .get()
    expect(SectionVersionSchema.parse(version)).toEqual({
      sectionId,
      version: 1,
      doc,
      createdAt: now,
    })

    const claim = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(ClaimSchema.parse(claim)).toEqual({
      id: claimId,
      sectionId,
      text: 'Transformers achieve 28.4 BLEU on WMT14.',
      passageIds: [fixtures.passages[1].id],
      runIds: [fixtures.runs[0].id],
      proofIds: [fixtures.proofs[0].id],
      status: 'unchecked',
    })

    const checks = project.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.sectionId, sectionId))
      .all()
    expect(checks).toHaveLength(2)
    for (const row of checks) {
      expect(CheckResultSchema.parse(row)).toEqual({
        claimId: row.claimId,
        check: row.check,
        ok: row.ok,
        detail: row.detail,
      })
    }
  })

  it('enforces unique version numbers per section and cascades deletes', () => {
    const { project } = setup()
    const now = 1_700_000_000_000
    const sectionId = SectionIdSchema.parse(newId('sec'))
    const claimId = ClaimIdSchema.parse(newId('clm'))

    project.db
      .insert(wr_Sections)
      .values({ id: sectionId, title: 'Methods', order: 2, createdAt: now, updatedAt: now })
      .run()

    project.db
      .insert(wr_SectionVersions)
      .values({
        id: `${sectionId}:v1`,
        sectionId,
        version: 1,
        doc: { type: 'doc' },
        createdAt: now,
      })
      .run()

    expect(() =>
      project.db
        .insert(wr_SectionVersions)
        .values({
          id: `${sectionId}:v1-dup`,
          sectionId,
          version: 1,
          doc: { type: 'doc' },
          createdAt: now,
        })
        .run(),
    ).toThrow()

    project.db
      .insert(wr_Claims)
      .values({
        id: claimId,
        sectionId,
        text: 'Claim',
        passageIds: [],
        runIds: [],
        status: 'unchecked',
        createdAt: now,
        updatedAt: now,
      })
      .run()

    project.db
      .insert(wr_CheckResults)
      .values({
        id: `${claimId}:quote`,
        claimId,
        sectionId,
        check: 'quote',
        ok: true,
        detail: 'ok',
        checkedAt: now,
      })
      .run()

    project.db.delete(wr_Sections).where(eq(wr_Sections.id, sectionId)).run()

    expect(project.db.select().from(wr_SectionVersions).all()).toEqual([])
    expect(project.db.select().from(wr_Claims).all()).toEqual([])
    expect(project.db.select().from(wr_CheckResults).all()).toEqual([])
  })

  it('requires wr_check_results to reference either a claim or a section', () => {
    const { project } = setup()
    const now = 1_700_000_000_000
    const sectionId = SectionIdSchema.parse(newId('sec'))
    const claimId = ClaimIdSchema.parse(newId('clm'))

    project.db
      .insert(wr_Sections)
      .values({ id: sectionId, title: 'Results', order: 3, createdAt: now, updatedAt: now })
      .run()

    project.db
      .insert(wr_Claims)
      .values({
        id: claimId,
        sectionId,
        text: 'A claim.',
        passageIds: [],
        runIds: [],
        status: 'unchecked',
        createdAt: now,
        updatedAt: now,
      })
      .run()

    expect(() =>
      project.db
        .insert(wr_CheckResults)
        .values({
          id: 'chk-missing-both',
          claimId: null,
          sectionId: null,
          check: 'doi',
          ok: false,
          detail: 'orphan check',
          checkedAt: now,
        })
        .run(),
    ).toThrow()

    // Claim-level result with sectionId omitted (NULL)
    project.db
      .insert(wr_CheckResults)
      .values({
        id: 'chk-claim-only',
        claimId,
        sectionId: null,
        check: 'quote',
        ok: true,
        detail: 'Quote matches.',
        checkedAt: now,
      })
      .run()

    // Claim-level result with both claimId and sectionId present
    project.db
      .insert(wr_CheckResults)
      .values({
        id: 'chk-claim-and-section',
        claimId,
        sectionId,
        check: 'numbers',
        ok: true,
        detail: 'Numbers match.',
        checkedAt: now,
      })
      .run()

    // Section-level result with claimId NULL
    project.db
      .insert(wr_CheckResults)
      .values({
        id: 'chk-section-only',
        claimId: null,
        sectionId,
        check: 'venue',
        ok: true,
        detail: 'Section fits venue rules.',
        checkedAt: now,
      })
      .run()

    expect(project.db.select().from(wr_CheckResults).all()).toHaveLength(3)
  })
})
