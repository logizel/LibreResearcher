import { type Passage, type PassageId, type QueryHandler, SectionIdSchema } from '@libre/contracts'
import { asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { wr_CheckResults, wr_Claims, wr_Sections, wr_SectionVersions } from '../db/schema'
import { type SaveSectionInput, SaveSectionInputSchema, writeSection } from '../db/sections'

export { SaveClaimInputSchema, type SaveSectionInput, SaveSectionInputSchema } from '../db/sections'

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

/**
 * The papers, runs, theorems and every passage a claim cites, loaded by id. A blank search finds nothing on
 * the real port, so claims never linked to the PDF with real data (M2 finding 2).
 */
const listClaimEvidence: QueryHandler<undefined> = {
  input: z.undefined(),
  async run(ctx) {
    const cited = new Set<PassageId>()
    for (const row of ctx.db.select({ passageIds: wr_Claims.passageIds }).from(wr_Claims).all()) {
      for (const id of row.passageIds) cited.add(id)
    }
    const [papers, runs, proofs] = await Promise.all([
      ctx.ports.papers.listPapers(),
      ctx.ports.runs.listRuns(),
      ctx.ports.runs.listProofs?.() ?? Promise.resolve([]),
    ])
    const passages: Passage[] = []
    for (const id of cited) {
      if (ctx.signal.aborted) throw ctx.signal.reason
      const passage = await ctx.ports.passages.getPassage(id)
      if (passage) passages.push(passage)
    }
    return { papers, passages, runs, proofs }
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
  'claims.evidence': listClaimEvidence,
  'passages.search': searchPassages,
}
