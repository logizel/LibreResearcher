import { type ClaimId, ClaimIdSchema, newId, type SectionId } from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { verifyAndPersistClaimDeterministic } from '../src/checks/verifyDeterministic'
import { wr_CheckResults, wr_Claims, wr_SectionVersions } from '../src/db/schema'
import { setup } from './setup'

describe('writing queries', () => {
  it('seeds a demonstration section with valid and failing claims idempotently', async () => {
    const { queries, project, events } = setup()

    const first = (await queries.call('writing', 'sections.seedDemo', undefined)) as {
      sectionId: SectionId
      seeded: boolean
    }
    expect(first.seeded).toBe(true)
    expect(events).toContainEqual({ type: 'data', module: 'writing', topic: 'sections' })
    expect(events).toContainEqual({ type: 'data', module: 'writing', topic: 'claims' })

    const second = (await queries.call('writing', 'sections.seedDemo', undefined)) as {
      sectionId: SectionId
      seeded: boolean
    }
    expect(second).toEqual({ sectionId: first.sectionId, seeded: false })

    const list = (await queries.call('writing', 'sections.list', undefined)) as {
      id: SectionId
      title: string
      latestVersion: number
      claimCount: number
    }[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: first.sectionId,
      title: 'Results (Sample)',
      latestVersion: 1,
      claimCount: 3,
    })

    const detail = (await queries.call('writing', 'sections.get', {
      sectionId: first.sectionId,
    })) as {
      claims: { id: ClaimId; text: string }[]
      versions: { version: number }[]
    }
    expect(detail.versions).toHaveLength(1)
    expect(detail.claims).toHaveLength(3)

    // Verify seeded claims deterministically: 1 passes deterministic checks, 2 fail.
    const ports = createFakePorts()
    const outcomes = await Promise.all(
      detail.claims.map((c) => verifyAndPersistClaimDeterministic(project.db, ports, c.id)),
    )
    expect(outcomes.filter((o) => o.nextStatus === 'unchecked')).toHaveLength(1)
    expect(outcomes.filter((o) => o.nextStatus === 'failed')).toHaveLength(2)
  })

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

  it('lists available papers, visible passages, and runs via claims.evidence', async () => {
    const { queries } = setup()

    const evidence = (await queries.call('writing', 'claims.evidence', undefined)) as {
      papers: unknown[]
      passages: { hiddenTextFlag: boolean }[]
      runs: unknown[]
    }

    expect(evidence.papers).toHaveLength(fixtures.papers.length)
    expect(evidence.runs).toHaveLength(fixtures.runs.length)
    expect(evidence.passages.length).toBe(fixtures.passages.filter((p) => !p.hiddenTextFlag).length)
    expect(evidence.passages.every((p) => !p.hiddenTextFlag)).toBe(true)
  })
})
