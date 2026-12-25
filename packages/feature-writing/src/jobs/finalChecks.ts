import type { JobHandler, ModelRegistry, Ports, QueryContext, Run, RunId } from '@libre/contracts'
import { desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { z } from 'zod'
import { type DoiCheckOptions, doiCheck } from '../checks/doi'
import { claimKey, proseCheck } from '../checks/prose'
import { similarityCheck } from '../checks/similarity'
import { venueCheck } from '../checks/venueRules'
import {
  citedPapers,
  loadManuscript,
  loadPaper,
  loadVenue,
  type ManuscriptSectionData,
  manuscriptHash,
  sameTitle,
} from '../db/manuscript'
import { type FinalCheck, type OpenItem, wr_FinalChecks } from '../db/schema'
import { loadAccepted, saveAccepted } from '../db/signoffs'
import { writeStatements } from '../statements'
import { GENERATED_SECTIONS } from '../venues'

export const FinalChecksInputSchema = z.object({})
export type FinalChecksInput = z.infer<typeof FinalChecksInputSchema>

/**
 * The claim check: every claim must have passed its checks. When only the two models could not
 * settle a claim ("unsure"), the researcher may read the source and accept it with a reason. A claim
 * that failed has a wrong quote, an untraced number or two models against it, and must be fixed.
 */
export function claimsCheck(
  sections: ManuscriptSectionData[],
  accepted: ReadonlyMap<string, string> = new Map(),
): FinalCheck {
  const claims = sections.flatMap((s) => s.claims.map((c) => ({ ...c, section: s.title })))
  if (claims.length === 0) {
    return {
      check: 'claim',
      ok: false,
      detail: 'Nothing in the paper is tied to a source yet.',
      items: ['The paper has no claims. Add its facts and results as claims, with their sources.'],
      open: [],
    }
  }
  const items: string[] = []
  const open: OpenItem[] = []
  let signed = 0
  for (const c of claims) {
    if (c.status === 'supported') continue
    const text = `${c.section}: "${c.text.slice(0, 200)}" is ${c.status}`
    if (c.status !== 'unsure') {
      items.push(text)
      continue
    }
    const key = claimKey(c)
    if (accepted.has(key)) signed++
    else open.push({ key, text })
  }
  const left = items.length + open.length
  return {
    check: 'claim',
    ok: left === 0,
    detail:
      left === 0
        ? `${claims.length - signed} of ${claims.length} claims are supported by their sources${signed > 0 ? `, and you accepted ${signed} yourself` : ''}.`
        : `${left} of ${claims.length} claims are not supported yet. Fix them in the editor, or wait for their checks to finish.`,
    items,
    open,
    accepted: signed,
  }
}

/** The newest final checks, and whether they still describe the manuscript as it is. */
export function latestFinalChecks(db: BetterSQLite3Database) {
  const row = db.select().from(wr_FinalChecks).orderBy(desc(wr_FinalChecks.createdAt)).get()
  if (!row) return null
  const current = manuscriptHash(db)
  return { ...row, stale: row.manuscriptHash !== current }
}

export interface FinalChecksDeps {
  doi?: DoiCheckOptions
}

export async function runFinalChecks(
  ctx: {
    db: BetterSQLite3Database
    ports: Ports
    models: ModelRegistry
    signal: AbortSignal
    settings: { unpaywallEmail?: string }
    progress?(message: string, data?: unknown): void
  },
  deps: FinalChecksDeps = {},
): Promise<{ ok: boolean; results: FinalCheck[]; manuscriptHash: string }> {
  ctx.progress?.('Writing the search methodology and the AI-use statement', { done: 0, total: 6 })
  const accepted = loadAccepted(ctx.db)
  await writeStatements(ctx)
  const sections = loadManuscript(ctx.db)
  const hash = manuscriptHash(ctx.db)
  const { profile } = loadVenue(ctx.db)
  // The app wrote these itself, from its own records.
  const written = sections.filter((s) => !GENERATED_SECTIONS.some((g) => sameTitle(g, s.title)))

  ctx.progress?.('Checking the claims', { done: 1, total: 6 })
  const claims = claimsCheck(written, accepted)

  ctx.progress?.('Looking for statements without a source', { done: 2, total: 6 })
  // The models read the sentences while this computer compares them: both take long.
  const reading = proseCheck({
    sections: written,
    models: ctx.models,
    accepted,
    runs: async (ids) =>
      (await Promise.all(ids.map((id) => ctx.ports.runs.getRun(id as RunId)))).filter(
        (run): run is Run => run !== null,
      ),
    signal: ctx.signal,
  })
  const comparing = similarityCheck(ctx.ports, written, {
    accepted,
    signal: ctx.signal,
    onSentence: (done, total) =>
      ctx.progress?.(`Comparing sentence ${done + 1} of ${total} with the collected papers`, {
        done,
        total,
      }),
  })
  const [prose, similarity] = await Promise.all([reading, comparing])

  ctx.progress?.('Checking the DOIs of the cited papers', { done: 3, total: 6 })
  const { papers } = await citedPapers(ctx.ports, sections, ctx.signal)
  const doi = await doiCheck(papers, {
    signal: ctx.signal,
    mailto: ctx.settings.unpaywallEmail || undefined,
    gapMs: 50,
    firstPage: async (paper) => {
      // Page 0 is the abstract from the search source, which proves nothing. A PDF starts at 1.
      const first = await ctx.ports.passages.listPassages?.({ paperIds: [paper.id], limit: 50 })
      const text = first?.filter((p) => p.page === 1).map((p) => p.text)
      return text?.length ? text.join(' ') : null
    },
    ...deps.doi,
  })

  ctx.progress?.('Checking the venue rules', { done: 5, total: 6 })
  const venue = venueCheck(profile, sections, { paper: loadPaper(ctx.db) })

  const results = [claims, prose, doi, similarity, venue]
  return { ok: results.every((r) => r.ok), results, manuscriptHash: hash }
}

/**
 * The researcher accepts one item that the newest checks left open, with a reason. The result is
 * updated in place, as running everything again takes minutes. The AI-use statement counts what was
 * accepted, so it is written again, and the fingerprint follows it.
 */
export async function acceptOpenItem(
  ctx: Pick<QueryContext, 'db' | 'ports' | 'audit'>,
  input: { check: FinalCheck['check']; key: string; reason: string },
): Promise<{ ok: boolean }> {
  const latest = latestFinalChecks(ctx.db)
  if (!latest) throw new Error('Run the final checks first.')
  if (latest.stale) {
    throw new Error('The manuscript changed after the final checks. Run them again.')
  }
  const item = latest.results
    .find((r) => r.check === input.check)
    ?.open?.find((o) => o.key === input.key)
  if (!item) throw new Error('That item is not open in the newest final checks.')

  const results = latest.results.map((r): FinalCheck => {
    if (r.check !== input.check) return r
    const open = (r.open ?? []).filter((o) => o.key !== input.key)
    const left = r.items.length + open.length
    const accepted = (r.accepted ?? 0) + 1
    return {
      ...r,
      open,
      accepted,
      ok: left === 0,
      detail: left === 0 ? `Nothing is left open. You accepted ${accepted} yourself.` : r.detail,
    }
  })
  const ok = results.every((r) => r.ok)
  saveAccepted(ctx.db, { ...input, text: item.text })
  ctx.audit({
    actor: 'researcher',
    action: 'final_checks.accepted',
    model: null,
    promptHash: null,
    detail: { check: input.check, text: item.text, reason: input.reason },
  })
  await writeStatements(ctx)
  ctx.db
    .update(wr_FinalChecks)
    .set({ ok, results, manuscriptHash: manuscriptHash(ctx.db) })
    .where(eq(wr_FinalChecks.id, latest.id))
    .run()
  return { ok }
}

/**
 * The checks before export: every claim supported, no statement of fact outside a claim, every cited DOI real and matching, no sentence
 * copied from a collected paper, and the venue's rules met. The newest result decides whether the
 * export may run; any later edit makes it stale.
 */
export function createFinalChecksJob(deps: FinalChecksDeps = {}): JobHandler<FinalChecksInput> {
  return {
    type: 'writing.finalChecks',
    input: FinalChecksInputSchema,
    // Free models take minutes per answer, and each sentence is compared for some seconds.
    limits: { maxMs: 2 * 60 * 60_000 },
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
