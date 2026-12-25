import { ClaimIdSchema, newId, type SectionId } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { wr_CheckResults, wr_Claims, wr_SectionVersions } from '../src/db/schema'
import { setup } from './setup'

describe('writing queries', () => {
  it('saves sections, increments versions, preserves unchanged claim status, resets edited claims, and deletes obsolete claims', async () => {
    const { queries, project } = setup()
    const keepId = ClaimIdSchema.parse(newId('clm'))
    const editId = ClaimIdSchema.parse(newId('clm'))
    const dropId = ClaimIdSchema.parse(newId('clm'))

    const v1 = (await queries.call('writing', 'sections.save', {
      title: 'Introduction',
      doc: { type: 'doc', content: [{ type: 'paragraph' }] },
      claims: [
        { id: keepId, text: 'Unchanged claim.', passageIds: [fixtures.passages[0].id], runIds: [] },
        { id: editId, text: 'Initial claim.', passageIds: [fixtures.passages[1].id], runIds: [] },
        { id: dropId, text: 'Obsolete claim.', passageIds: [fixtures.passages[1].id], runIds: [] },
      ],
    })) as { sectionId: SectionId; version: number }

    expect(v1.version).toBe(1)

    // Simulate prior verification statuses and check results before v2 save.
    project.db.update(wr_Claims).set({ status: 'supported' }).where(eq(wr_Claims.id, keepId)).run()
    project.db.update(wr_Claims).set({ status: 'supported' }).where(eq(wr_Claims.id, editId)).run()
    project.db
      .insert(wr_CheckResults)
      .values([
        {
          id: `${keepId}:claim`,
          claimId: keepId,
          sectionId: v1.sectionId,
          check: 'claim',
          ok: true,
          detail: 'ok',
          checkedAt: 100,
        },
        {
          id: `${editId}:claim`,
          claimId: editId,
          sectionId: v1.sectionId,
          check: 'claim',
          ok: true,
          detail: 'ok',
          checkedAt: 100,
        },
      ])
      .run()

    const v2 = (await queries.call('writing', 'sections.save', {
      sectionId: v1.sectionId,
      title: 'Introduction (Revised)',
      doc: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'v2' }] }],
      },
      claims: [
        { id: keepId, text: 'Unchanged claim.', passageIds: [fixtures.passages[0].id], runIds: [] },
        {
          id: editId,
          text: 'Edited claim text.',
          passageIds: [fixtures.passages[1].id],
          runIds: [],
        },
      ],
    })) as { sectionId: SectionId; version: number }

    expect(v2).toEqual({
      sectionId: v1.sectionId,
      version: 2,
      claimIds: [keepId, editId],
      changedClaimIds: [editId],
    })

    const versions = project.db
      .select()
      .from(wr_SectionVersions)
      .where(eq(wr_SectionVersions.sectionId, v1.sectionId))
      .all()
    expect(versions.map((v) => v.version).sort()).toEqual([1, 2])

    const keepRow = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, keepId)).get()
    const editRow = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, editId)).get()
    const dropRow = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, dropId)).get()

    expect(keepRow?.status).toBe('supported')
    expect(editRow?.status).toBe('unchecked')
    expect(dropRow).toBeUndefined()

    // Check results kept for unchanged claim, cleared for edited claim.
    expect(
      project.db.select().from(wr_CheckResults).where(eq(wr_CheckResults.claimId, keepId)).all(),
    ).toHaveLength(1)
    expect(
      project.db.select().from(wr_CheckResults).where(eq(wr_CheckResults.claimId, editId)).all(),
    ).toEqual([])
  })

  it('loads the passages that claims cite by id, and searches passages for the picker', async () => {
    const { queries } = setup()
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    const visible = fixtures.passages.find((p) => !p.hiddenTextFlag)
    await queries.call('writing', 'sections.save', {
      title: 'Results',
      doc: { type: 'doc', content: [] },
      claims: [
        {
          text: 'Cites two passages.',
          passageIds: [visible?.id, hidden?.id],
          runIds: [],
        },
      ],
    })

    const evidence = (await queries.call('writing', 'claims.evidence', undefined)) as {
      papers: unknown[]
      passages: { id: string }[]
      runs: unknown[]
      proofs: unknown[]
    }
    expect(evidence.papers).toHaveLength(fixtures.papers.length)
    expect(evidence.runs).toHaveLength(fixtures.runs.length)
    expect(evidence.proofs).toEqual(fixtures.proofs)
    // The hidden passage never comes back, even when a claim cites it.
    expect(evidence.passages.map((p) => p.id)).toEqual([visible?.id])

    const found = (await queries.call('writing', 'passages.search', { text: 'transformer' })) as {
      passage: { hiddenTextFlag: boolean }
      title: string
    }[]
    expect(found.length).toBeGreaterThan(0)
    expect(found.every((f) => !f.passage.hiddenTextFlag && f.title.length > 0)).toBe(true)
    expect(await queries.call('writing', 'passages.search', { text: '   ' })).toEqual([])
  })
})
