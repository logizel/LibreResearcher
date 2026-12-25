import {
  type ClaimId,
  ClaimIdSchema,
  GapIdSchema,
  newId,
  PassageIdSchema,
  ProofIdSchema,
  RunIdSchema,
  type SectionId,
  SectionIdSchema,
} from '@libre/contracts'
import { eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { z } from 'zod'
import { wr_CheckResults, wr_Claims, wr_Sections, wr_SectionVersions } from './schema'

export const SaveClaimInputSchema = z.object({
  id: ClaimIdSchema.optional(),
  text: z.string().trim().min(1),
  passageIds: z.array(PassageIdSchema),
  runIds: z.array(RunIdSchema),
  proofIds: z.array(ProofIdSchema).optional(),
})

export const SaveSectionInputSchema = z.object({
  sectionId: SectionIdSchema.optional(),
  title: z.string().trim().min(1),
  order: z.number().int().optional(),
  gapId: GapIdSchema.nullable().optional(),
  doc: z.unknown(),
  claims: z.array(SaveClaimInputSchema),
})

export type SaveSectionInput = z.infer<typeof SaveSectionInputSchema>

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

export interface SavedSection {
  sectionId: SectionId
  version: number
  claimIds: ClaimId[]
  /** New or edited claims, which the checks should run on again. */
  changedClaimIds: ClaimId[]
}

/**
 * Saves a section as a new version, with its claims. New and edited claims become unchecked, and
 * their old check results go. Claims no longer in the section are deleted. One transaction.
 */
export function writeSection(db: BetterSQLite3Database, input: SaveSectionInput): SavedSection {
  const now = Date.now()
  const providedIds = input.claims.flatMap((c) => (c.id ? [c.id] : []))
  if (new Set(providedIds).size !== providedIds.length) {
    throw new Error('Duplicate claim IDs are not allowed in a single section save')
  }

  return db.transaction((tx) => {
    let sectionId = input.sectionId
    if (sectionId) {
      const existingSection = tx
        .select()
        .from(wr_Sections)
        .where(eq(wr_Sections.id, sectionId))
        .get()
      if (!existingSection) {
        throw new Error(`Section "${sectionId}" not found`)
      }
      tx.update(wr_Sections)
        .set({
          title: input.title,
          ...(input.order !== undefined ? { order: input.order } : {}),
          ...(input.gapId !== undefined ? { gapId: input.gapId } : {}),
          updatedAt: now,
        })
        .where(eq(wr_Sections.id, sectionId))
        .run()
    } else {
      sectionId = SectionIdSchema.parse(newId('sec'))
      const maxOrderRow = tx
        .select({ maxOrder: sql<number | null>`max(${wr_Sections.order})` })
        .from(wr_Sections)
        .get()
      const nextOrder = input.order ?? (maxOrderRow?.maxOrder ?? 0) + 1
      tx.insert(wr_Sections)
        .values({
          id: sectionId,
          title: input.title,
          order: nextOrder,
          gapId: input.gapId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run()
    }

    const maxVersionRow = tx
      .select({ maxVersion: sql<number | null>`max(${wr_SectionVersions.version})` })
      .from(wr_SectionVersions)
      .where(eq(wr_SectionVersions.sectionId, sectionId))
      .get()
    const version = (maxVersionRow?.maxVersion ?? 0) + 1

    tx.insert(wr_SectionVersions)
      .values({
        id: `${sectionId}:v${version}`,
        sectionId,
        version,
        doc: input.doc,
        createdAt: now,
      })
      .run()

    const existingClaims = tx
      .select()
      .from(wr_Claims)
      .where(eq(wr_Claims.sectionId, sectionId))
      .all()
    const existingById = new Map(existingClaims.map((c) => [c.id, c]))
    const incomingIds = new Set<ClaimId>()
    const savedClaimIds: ClaimId[] = []
    // New or edited claims: the screen re-runs the checks on them after the save.
    const changedClaimIds: ClaimId[] = []

    for (const item of input.claims) {
      const claimId = item.id ?? ClaimIdSchema.parse(newId('clm'))
      const proofIds = item.proofIds ?? []
      incomingIds.add(claimId)
      savedClaimIds.push(claimId)
      const existing = existingById.get(claimId)

      if (!existing) {
        changedClaimIds.push(claimId)
        tx.insert(wr_Claims)
          .values({
            id: claimId,
            sectionId,
            text: item.text,
            passageIds: item.passageIds,
            runIds: item.runIds,
            proofIds,
            status: 'unchecked',
            createdAt: now,
            updatedAt: now,
          })
          .run()
        continue
      }

      const changed =
        existing.text !== item.text ||
        !arraysEqual(existing.passageIds, item.passageIds) ||
        !arraysEqual(existing.runIds, item.runIds) ||
        !arraysEqual(existing.proofIds, proofIds)

      if (changed) {
        changedClaimIds.push(claimId)
        tx.update(wr_Claims)
          .set({
            text: item.text,
            passageIds: item.passageIds,
            runIds: item.runIds,
            proofIds,
            status: 'unchecked',
            updatedAt: now,
          })
          .where(eq(wr_Claims.id, claimId))
          .run()
        // Remove stale check results for edited claims until re-verified.
        tx.delete(wr_CheckResults).where(eq(wr_CheckResults.claimId, claimId)).run()
      }
    }

    for (const existing of existingClaims) {
      if (!incomingIds.has(existing.id)) {
        tx.delete(wr_Claims).where(eq(wr_Claims.id, existing.id)).run()
      }
    }

    return { sectionId, version, claimIds: savedClaimIds, changedClaimIds }
  })
}
