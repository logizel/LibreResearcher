import type { JobHandler, Ports } from '@libre/contracts'
import { desc } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { z } from 'zod'
import { type DoiCheckOptions, doiCheck } from '../checks/doi'
import { similarityCheck } from '../checks/similarity'
import { venueCheck } from '../checks/venueRules'
import {
  citedPapers,
  loadManuscript,
  loadVenue,
  type ManuscriptSectionData,
  manuscriptHash,
  sameTitle,
} from '../db/manuscript'
import { type FinalCheck, wr_FinalChecks } from '../db/schema'
import { writeStatements } from '../statements'
import { GENERATED_SECTIONS } from '../venues'

export const FinalChecksInputSchema = z.object({})
export type FinalChecksInput = z.infer<typeof FinalChecksInputSchema>

/** The claim check: every claim must have passed its checks. */
export function claimsCheck(sections: ManuscriptSectionData[]): FinalCheck {
  const claims = sections.flatMap((s) => s.claims.map((c) => ({ ...c, section: s.title })))
  const items = claims
    .filter((c) => c.status !== 'supported')
    .map((c) => `${c.section}: "${c.text.slice(0, 100)}" is ${c.status}`)
  return {
    check: 'claim',
    ok: items.length === 0,
    detail:
      items.length === 0
        ? `All ${claims.length} claims are supported by their sources.`
        : `${items.length} of ${claims.length} claims are not supported yet. Fix them in the editor, or wait for their checks to finish.`,
    items,
  }
}

/** The newest final checks, and whether they still describe the manuscript as it is. */
export function latestFinalChecks(db: BetterSQLite3Database) {
  const row = db.select().from(wr_FinalChecks).orderBy(desc(wr_FinalChecks.createdAt)).get()
  if (!row) return null
  const current = manuscriptHash(loadManuscript(db))
  return { ...row, stale: row.manuscriptHash !== current }
}

export interface FinalChecksDeps {
  doi?: DoiCheckOptions
}

export async function runFinalChecks(
  ctx: {
    db: BetterSQLite3Database
    ports: Ports
    signal: AbortSignal
    settings: { unpaywallEmail?: string }
    progress?(message: string, data?: unknown): void
  },
  deps: FinalChecksDeps = {},
): Promise<{ ok: boolean; results: FinalCheck[]; manuscriptHash: string }> {
  ctx.progress?.('Writing the search methodology and the AI-use statement', { done: 0, total: 5 })
  await writeStatements(ctx)
  const sections = loadManuscript(ctx.db)
  const hash = manuscriptHash(sections)
  const { profile } = loadVenue(ctx.db)

  ctx.progress?.('Checking the claims', { done: 1, total: 5 })
  const claims = claimsCheck(sections)

  ctx.progress?.('Checking the DOIs of the cited papers', { done: 2, total: 5 })
  const { papers } = await citedPapers(ctx.ports, sections, ctx.signal)
  const doi = await doiCheck(papers, {
    signal: ctx.signal,
    mailto: ctx.settings.unpaywallEmail || undefined,
    gapMs: 50,
    ...deps.doi,
  })

  ctx.progress?.('Comparing the text with the collected papers', { done: 3, total: 5 })
  const written = sections.filter((s) => !GENERATED_SECTIONS.some((g) => sameTitle(g, s.title)))
  const similarity = await similarityCheck(ctx.ports, written, {
    signal: ctx.signal,
    onSentence: (done, total) =>
      ctx.progress?.(`Comparing sentence ${done + 1} of ${total} with the collected papers`, {
        done,
        total,
      }),
  })

  ctx.progress?.('Checking the venue rules', { done: 4, total: 5 })
  const venue = venueCheck(profile, sections)

  const results = [claims, doi, similarity, venue]
  return { ok: results.every((r) => r.ok), results, manuscriptHash: hash }
}

/**
 * The checks before export: every claim supported, every cited DOI real and matching, no sentence
 * copied from a collected paper, and the venue's rules met. The newest result decides whether the
 * export may run; any later edit makes it stale.
 */
export function createFinalChecksJob(deps: FinalChecksDeps = {}): JobHandler<FinalChecksInput> {
  return {
    type: 'writing.finalChecks',
    input: FinalChecksInputSchema,
    limits: { maxMs: 30 * 60_000 },
    async run(ctx) {
      const result = await runFinalChecks(ctx, deps)
      const row = {
        id: ctx.jobId,
        ok: result.ok,
        results: result.results,
        manuscriptHash: result.manuscriptHash,
        createdAt: Date.now(),
      }
      ctx.db
        .insert(wr_FinalChecks)
        .values(row)
        .onConflictDoUpdate({ target: wr_FinalChecks.id, set: row })
        .run()
      ctx.audit({
        actor: 'system',
        action: 'final_checks.run',
        model: null,
        promptHash: null,
        detail: {
          ok: result.ok,
          failed: result.results.filter((r) => !r.ok).map((r) => r.check),
        },
      })
      ctx.dataChanged('finalChecks')
      ctx.dataChanged('sections')
      return { ok: result.ok, failed: result.results.filter((r) => !r.ok).length }
    },
  }
}

export const finalChecksJob = createFinalChecksJob()
