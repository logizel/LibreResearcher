import {
  ClaimIdSchema,
  newId,
  type Passage,
  type PassageId,
  type QueryHandler,
  type RunId,
  SectionIdSchema,
} from '@libre/contracts'
import { asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { wr_CheckResults, wr_Claims, wr_Sections, wr_SectionVersions } from '../db/schema'
import { type SaveSectionInput, SaveSectionInputSchema, writeSection } from '../db/sections'

export { SaveClaimInputSchema, type SaveSectionInput, SaveSectionInputSchema } from '../db/sections'

const MISSING_PASSAGE_ID = 'pas_00000000-0000-4000-8000-999999999999' as PassageId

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
    const saved = writeSection(ctx.db, input)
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

    // A blank search finds nothing on the real port (M2 finding 2), so list passages instead.
    const [passages, runs] = await Promise.all([
      ctx.ports.passages.listPassages
        ? ctx.ports.passages.listPassages({ limit: 50 })
        : Promise.resolve([] as Passage[]),
      ctx.ports.runs.listRuns(),
    ])
    if (ctx.signal.aborted) throw ctx.signal.reason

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

/**
 * The papers, runs and every passage a claim cites, loaded by id. A blank search finds nothing on
 * the real port, so claims never linked to the PDF with real data (M2 finding 2).
 */
const listClaimEvidence: QueryHandler<undefined> = {
  input: z.undefined(),
  async run(ctx) {
    const cited = new Set<PassageId>()
    for (const row of ctx.db.select({ passageIds: wr_Claims.passageIds }).from(wr_Claims).all()) {
      for (const id of row.passageIds) cited.add(id)
    }
    const [papers, runs] = await Promise.all([
      ctx.ports.papers.listPapers(),
      ctx.ports.runs.listRuns(),
    ])
    const passages: Passage[] = []
    for (const id of cited) {
      if (ctx.signal.aborted) throw ctx.signal.reason
      const passage = await ctx.ports.passages.getPassage(id)
      if (passage) passages.push(passage)
    }
    return { papers, passages, runs }
  },
}

/** The passage picker: the passages that best match what the researcher typed. */
const searchPassages: QueryHandler<{ text: string }> = {
  input: z.object({ text: z.string().max(2000) }),
  async run(ctx, { text }) {
    if (!text.trim()) return []
    const hits = await ctx.ports.passages.searchPassages({ text, limit: 15 })
    const papers = new Map<string, string>()
    const out = []
    for (const hit of hits) {
      let title = papers.get(hit.passage.paperId)
      if (title === undefined) {
        title = (await ctx.ports.papers.getPaper(hit.passage.paperId))?.title ?? 'Unknown paper'
        papers.set(hit.passage.paperId, title)
      }
      out.push({ passage: hit.passage, title })
    }
    return out
  },
}

export const writingQueries = {
  'sections.list': listSections,
  'sections.get': getSection,
  'sections.save': saveSection,
  'sections.seedDemo': seedDemoSection,
  'claims.evidence': listClaimEvidence,
  'passages.search': searchPassages,
}
