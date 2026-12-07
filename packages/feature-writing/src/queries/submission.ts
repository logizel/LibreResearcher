import type { QueryHandler } from '@libre/contracts'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { loadManuscript, loadVenue, projectInfo, saveVenue } from '../db/manuscript'
import { wr_Exports, wr_Reviews } from '../db/schema'
import { countWords } from '../doc'
import { latestFinalChecks } from '../jobs/finalChecks'
import { VenueProfileSchema } from '../venues'

/** What the Writing home and the Submission screen show: the gap, the venue and the draft's size. */
const status: QueryHandler<undefined> = {
  input: z.undefined(),
  async run(ctx) {
    const gap = await ctx.ports.ideas.getChosenGap()
    const sections = loadManuscript(ctx.db)
    const claims = sections.flatMap((s) => s.claims)
    const { profile, saved } = loadVenue(ctx.db)
    return {
      project: projectInfo(ctx.db),
      gap,
      venue: profile,
      venueSaved: saved,
      sections: sections.length,
      words: sections.reduce((n, s) => n + countWords(s.text), 0),
      claims: claims.length,
      claimsByStatus: {
        supported: claims.filter((c) => c.status === 'supported').length,
        unsure: claims.filter((c) => c.status === 'unsure').length,
        failed: claims.filter((c) => c.status === 'failed').length,
        unchecked: claims.filter((c) => c.status === 'unchecked').length,
      },
    }
  },
}

const venueGet: QueryHandler<undefined> = {
  input: z.undefined(),
  run: (ctx) => loadVenue(ctx.db),
}

const venueSave: QueryHandler<z.infer<typeof VenueProfileSchema>> = {
  input: VenueProfileSchema,
  run(ctx, profile) {
    saveVenue(ctx.db, profile)
    ctx.audit({
      actor: 'researcher',
      action: 'venue.saved',
      model: null,
      promptHash: null,
      detail: { name: profile.name },
    })
    ctx.dataChanged('venue')
    return { ok: true }
  },
}

/** The reviews of the newest review job, the area chair last. */
const reviewsList: QueryHandler<undefined> = {
  input: z.undefined(),
  run(ctx) {
    const latest = ctx.db.select().from(wr_Reviews).orderBy(desc(wr_Reviews.createdAt)).get()
    if (!latest) return { jobId: null, reviews: [] }
    const reviews = ctx.db
      .select()
      .from(wr_Reviews)
      .where(eq(wr_Reviews.jobId, latest.jobId))
      .all()
      .sort((a, b) => Number(a.isAreaChair) - Number(b.isAreaChair) || a.createdAt - b.createdAt)
    return { jobId: latest.jobId, reviews }
  },
}

const finalChecksLatest: QueryHandler<undefined> = {
  input: z.undefined(),
  run: (ctx) => latestFinalChecks(ctx.db),
}

const exportsList: QueryHandler<undefined> = {
  input: z.undefined(),
  run: (ctx) => ctx.db.select().from(wr_Exports).orderBy(desc(wr_Exports.createdAt)).all(),
}

/** One exported file's bytes, for the screen to save where the researcher wants. */
const exportsFile: QueryHandler<{ exportId: string; file: string }> = {
  input: z.object({ exportId: z.string(), file: z.string() }),
  async run(ctx, input) {
    const row = ctx.db.select().from(wr_Exports).where(eq(wr_Exports.id, input.exportId)).get()
    if (!row?.files.includes(input.file)) throw new Error('That file is not part of the export')
    return { name: input.file, bytes: await ctx.readFile(`${row.folder}/${input.file}`) }
  },
}

export const submissionQueries = {
  'manuscript.status': status,
  'venue.get': venueGet,
  'venue.save': venueSave,
  'reviews.list': reviewsList,
  'finalChecks.latest': finalChecksLatest,
  'exports.list': exportsList,
  'exports.file': exportsFile,
}
