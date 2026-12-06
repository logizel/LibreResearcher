import {
  type ClaimId,
  ClaimIdSchema,
  GapIdSchema,
  newId,
  type PassageId,
  PassageIdSchema,
  type QueryHandler,
  type RunId,
  RunIdSchema,
  SectionIdSchema,
} from '@libre/contracts'
import { asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { wr_CheckResults, wr_Claims, wr_Sections, wr_SectionVersions } from '../db/schema'

const MISSING_PASSAGE_ID = 'pas_00000000-0000-4000-8000-999999999999' as PassageId

export const SaveClaimInputSchema = z.object({
  id: ClaimIdSchema.optional(),
  text: z.string().trim().min(1),
  passageIds: z.array(PassageIdSchema),
  runIds: z.array(RunIdSchema),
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

const listSections: QueryHandler<undefined> = {
  input: z.undefined(),
  run(ctx) {
    const sections = ctx.db
      .select()
      .from(wr_Sections)
      .orderBy(asc(wr_Sections.order), asc(wr_Sections.createdAt))
      .all()

    const versionRows = ctx.db
      .select({
        sectionId: wr_SectionVersions.sectionId,
        maxVersion: sql<number>`max(${wr_SectionVersions.version})`,
      })
      .from(wr_SectionVersions)
      .groupBy(wr_SectionVersions.sectionId)
      .all()
    const versionBySection = new Map(versionRows.map((r) => [r.sectionId, r.maxVersion]))

    const claimRows = ctx.db
      .select({
        sectionId: wr_Claims.sectionId,
        count: sql<number>`count(*)`,
      })
      .from(wr_Claims)
      .groupBy(wr_Claims.sectionId)
      .all()
    const claimCountBySection = new Map(claimRows.map((r) => [r.sectionId, r.count]))

    return sections.map((s) => ({
      ...s,
      latestVersion: versionBySection.get(s.id) ?? 0,
      claimCount: claimCountBySection.get(s.id) ?? 0,
    }))
  },
}

const getSection: QueryHandler<{ sectionId: z.infer<typeof SectionIdSchema> }> = {
  input: z.object({ sectionId: SectionIdSchema }),
  run(ctx, { sectionId }) {
    const section = ctx.db.select().from(wr_Sections).where(eq(wr_Sections.id, sectionId)).get()
    if (!section) {
      throw new Error(`Section "${sectionId}" not found`)
    }

    const versions = ctx.db
      .select()
      .from(wr_SectionVersions)
      .where(eq(wr_SectionVersions.sectionId, sectionId))
      .orderBy(desc(wr_SectionVersions.version))
      .all()

    const claims = ctx.db
      .select()
      .from(wr_Claims)
      .where(eq(wr_Claims.sectionId, sectionId))
      .orderBy(asc(wr_Claims.createdAt), asc(wr_Claims.id))
      .all()

    const checkResults = ctx.db
      .select()
      .from(wr_CheckResults)
      .where(eq(wr_CheckResults.sectionId, sectionId))
      .orderBy(asc(wr_CheckResults.checkedAt), asc(wr_CheckResults.id))
      .all()

    return {
      section,
      latestVersion: versions[0] ?? null,
      versions,
      claims,
      checkResults,
    }
  },
}

const saveSection: QueryHandler<SaveSectionInput> = {
  input: SaveSectionInputSchema,
  run(ctx, input) {
    const now = Date.now()
    const providedIds = input.claims.flatMap((c) => (c.id ? [c.id] : []))
    if (new Set(providedIds).size !== providedIds.length) {
      throw new Error('Duplicate claim IDs are not allowed in a single section save')
    }

    const saved = ctx.db.transaction((tx) => {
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

      for (const item of input.claims) {
        const claimId = item.id ?? ClaimIdSchema.parse(newId('clm'))
        incomingIds.add(claimId)
        savedClaimIds.push(claimId)
        const existing = existingById.get(claimId)

        if (!existing) {
          tx.insert(wr_Claims)
            .values({
              id: claimId,
              sectionId,
              text: item.text,
              passageIds: item.passageIds,
              runIds: item.runIds,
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
          !arraysEqual(existing.runIds, item.runIds)

        if (changed) {
          tx.update(wr_Claims)
            .set({
              text: item.text,
              passageIds: item.passageIds,
              runIds: item.runIds,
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

      return { sectionId, version, claimIds: savedClaimIds }
    })

    ctx.dataChanged('sections')
    ctx.dataChanged('claims')
    ctx.dataChanged('checks')
    return saved
  },
}

const seedDemoSection: QueryHandler<undefined> = {
  input: z.undefined(),
  async run(ctx) {
    const existing = ctx.db
      .select()
      .from(wr_Sections)
      .where(eq(wr_Sections.title, 'Results (Sample)'))
      .get()
    if (existing) {
      return { sectionId: existing.id, seeded: false }
    }

    const [hits, runs] = await Promise.all([
      ctx.ports.passages.searchPassages({ text: ' ', limit: 10 }),
      ctx.ports.runs.listRuns(),
    ])
    if (ctx.signal.aborted) throw ctx.signal.reason

    const passages = hits.map((h) => h.passage)
    const bleuPassage = passages.find((p) => p.text.includes('28.4')) ?? passages[0]
    const firstRun = runs[0]

    const validClaimId = ClaimIdSchema.parse(newId('clm'))
    const failingNumbersClaimId = ClaimIdSchema.parse(newId('clm'))
    const missingCitationClaimId = ClaimIdSchema.parse(newId('clm'))

    const validText = bleuPassage
      ? bleuPassage.text.includes('achieves 28.4 BLEU')
        ? firstRun && typeof firstRun.metrics.bleu === 'number'
          ? `Prior work reports "achieves 28.4 BLEU" while our run achieved ${firstRun.metrics.bleu}.`
          : 'Prior work reports "achieves 28.4 BLEU" on the benchmark.'
        : `Prior work notes "${bleuPassage.text.slice(0, 48)}".`
      : 'Sample claim without available literature passages.'

    const validPassageIds: PassageId[] = bleuPassage ? [bleuPassage.id] : []
    const validRunIds: RunId[] = firstRun ? [firstRun.id] : []
    const badClaimPassageIds: PassageId[] = bleuPassage ? [bleuPassage.id] : []

    const claimsToInsert = [
      {
        id: validClaimId,
        text: validText,
        passageIds: validPassageIds,
        runIds: validRunIds,
      },
      {
        id: failingNumbersClaimId,
        text: 'Our baseline "improves accuracy on every task" and reaches 99.5.',
        passageIds: badClaimPassageIds,
        runIds: [] as RunId[],
      },
      {
        id: missingCitationClaimId,
        text: 'This claim cites an unresolved passage reference.',
        passageIds: [MISSING_PASSAGE_ID],
        runIds: [] as RunId[],
      },
    ]

    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              marks: [{ type: 'aiHighlight' }],
              text: 'AI draft: Experimental evaluation compares our method against established Transformer baselines.',
            },
          ],
        },
        ...claimsToInsert.map((c) => ({
          type: 'claimBlock',
          attrs: {
            claimId: c.id,
            text: c.text,
            passageIds: c.passageIds,
            runIds: c.runIds,
            status: 'unchecked',
          },
        })),
      ],
    }

    const now = Date.now()
    const sectionId = ctx.db.transaction((tx) => {
      const id = SectionIdSchema.parse(newId('sec'))
      const maxOrderRow = tx
        .select({ maxOrder: sql<number | null>`max(${wr_Sections.order})` })
        .from(wr_Sections)
        .get()
      const order = (maxOrderRow?.maxOrder ?? 0) + 1

      tx.insert(wr_Sections)
        .values({
          id,
          title: 'Results (Sample)',
          order,
          gapId: null,
          createdAt: now,
          updatedAt: now,
        })
        .run()

      tx.insert(wr_SectionVersions)
        .values({
          id: `${id}:v1`,
          sectionId: id,
          version: 1,
          doc,
          createdAt: now,
        })
        .run()

      for (const c of claimsToInsert) {
        tx.insert(wr_Claims)
          .values({
            id: c.id,
            sectionId: id,
            text: c.text,
            passageIds: c.passageIds,
            runIds: c.runIds,
            status: 'unchecked',
            createdAt: now,
            updatedAt: now,
          })
          .run()
      }

      return id
    })

    ctx.dataChanged('sections')
    ctx.dataChanged('claims')
    return { sectionId, seeded: true }
  },
}

const listClaimEvidence: QueryHandler<undefined> = {
  input: z.undefined(),
  async run(ctx) {
    const [papers, passageHits, runs] = await Promise.all([
      ctx.ports.papers.listPapers(),
      ctx.ports.passages.searchPassages({ text: ' ', limit: 50 }),
      ctx.ports.runs.listRuns(),
    ])
    return {
      papers,
      passages: passageHits.map((h) => h.passage),
      runs,
    }
  },
}

export const writingQueries = {
  'sections.list': listSections,
  'sections.get': getSection,
  'sections.save': saveSection,
  'sections.seedDemo': seedDemoSection,
  'claims.evidence': listClaimEvidence,
}
