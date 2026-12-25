import { createHash } from 'node:crypto'
import {
  type Claim,
  type ClaimId,
  ClaimIdSchema,
  type DraftJobInput,
  DraftJobInputSchema,
  type Gap,
  type JobHandler,
  type Passage,
  type PassageId,
  type ProofId,
  type RunId,
  SectionIdSchema,
} from '@libre/contracts'
import { retryOnBadShape } from '@libre/core'
import { generateText, Output } from 'ai'
import { desc } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { z } from 'zod'
import { checkNumbersMatch } from '../checks/numbersMatch'
import { statementAsPassage } from '../checks/sources'
import { loadManuscript, loadVenue, projectInfo, sameTitle } from '../db/manuscript'
import { wr_Claims, wr_Sections } from '../db/schema'
import { writeSection } from '../db/sections'
import { type DraftBlock, docFromBlocks } from '../doc'
import { stableClaimId } from '../ids'
import { GENERATED_SECTIONS } from '../venues'
import { draftContext } from './draftContext'

/** What the drafting model writes for one section. */
export const DraftSectionSchema = z.object({
  // One loose block shape rather than a union: small models write "Claim", leave out an empty
  // runIds, or cite an id slightly wrong. The job keeps 40 blocks and only ids it showed.
  blocks: z.array(
    z.object({
      kind: z.string(),
      text: z.string(),
      passageIds: z.array(z.string()).optional(),
      runIds: z.array(z.string()).optional(),
      proofIds: z.array(z.string()).optional(),
    }),
  ),
})

const MAX_BLOCKS = 40

interface Checkpoint {
  done: string[]
  claimIds: string[]
}

/** A claim-shaped wrapper, so the numbers check can clean any text. */
const asClaim = (text: string): Claim => ({
  id: ClaimIdSchema.parse('clm_00000000-0000-4000-8000-000000000000'),
  sectionId: SectionIdSchema.parse('sec_00000000-0000-4000-8000-000000000000'),
  text,
  passageIds: [],
  runIds: [],
  status: 'unchecked',
})

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * The sections a redraft touches. The request holds one reviewer point per line. A point that
 * names sections ("the Method section…") redrafts those; a point that names none redrafts every
 * section, and so does a draft with no request.
 */
export function sectionsFor(all: string[], request?: string): string[] {
  const points = (request ?? '')
    .split('\n')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
  if (points.length === 0) return all
  const named = points.map((p) => all.filter((t) => p.includes(t.toLowerCase())))
  if (named.some((n) => n.length === 0)) return all
  return all.filter((t) => named.some((n) => n.includes(t)))
}

const MAX_SEARCHES = 12
const PASSAGES_PER_POINT = 3

/** The points of a request that matter to one section: those that name it, and those that name none. */
function pointsFor(section: string, all: string[], request?: string): string[] {
  const names = (point: string, title: string) => point.toLowerCase().includes(title.toLowerCase())
  return (request ?? '')
    .split('\n')
    .map((p) => p.replace(/^[-*\s]+/, '').trim())
    .filter((p) => p !== '')
    .filter((p) => names(p, section) || !all.some((title) => names(p, title)))
}

export function draftPrompt(opts: {
  section: string
  sections: string[]
  venue: string
  gap: Gap
  context: string
  previous: string
  request?: string
  /** There are machine-checked theorems to cite. */
  theorems?: boolean
  /** What the other sections already claim, so this one does not say it again. */
  said?: string[]
}): string {
  return [
    `You are the drafting agent. Write the "${opts.section}" section of a paper for ${opts.venue}.`,
    `The paper's sections are: ${opts.sections.join(', ')}. Write only "${opts.section}".`,
    '',
    `The paper is about this research gap (${opts.gap.kind}): ${opts.gap.description}`,
    '',
    'Write the section as a list of blocks:',
    '- "claim": one sentence that states a fact, a finding of prior work, or a result. Every claim',
    '  cites the passages (P1, P2…) or experiment runs (R1, R2…) that support it, by their exact',
    '  labels from below, in passageIds and runIds. Every number in a claim must appear in a cited',
    '  passage or run.',
    ...(opts.theorems
      ? [
          '  A claim that states one of our machine-checked theorems (PF1, PF2…) names it in proofIds.',
        ]
      : []),
    '- "text": connecting prose with no facts, no numbers and no findings: transitions, the plan of',
    '  the section, the research question in your own words. Before export, two other models read',
    '  every "text" block and stop any that states a fact, so put facts in claims.',
    'Keep the conditions of every finding you cite: "without explicit regularization", "only for full',
    'batches", "in one of three datasets". A finding without its condition is a different claim, and',
    'the checks will fail it. The "conditions" cells of the evidence table name them. Say each finding',
    'once in the paper, in the section where it matters most.',
    'Never invent an id, a number, a paper or a result. Quote a passage only word for word, inside',
    'double quotes. If the sources do not support something, leave it out.',
    'The research gap above was written by a model and can be wrong. When a source says otherwise, the',
    'source is right: report what it found, also when that makes the gap smaller.',
    ...(opts.request
      ? ['', 'Revise the section to address these reviewer points:', opts.request]
      : []),
    ...(opts.said && opts.said.length > 0
      ? [
          '',
          '## Already said in other sections. Do not repeat these sentences',
          ...opts.said.map((t) => `- ${t}`),
        ]
      : []),
    ...(opts.previous ? ['', '## The current version of this section', opts.previous] : []),
    '',
    opts.context,
    '',
    'Answer with one JSON object:',
    '{ "blocks": [{ "kind": "text", "text": "..." }, { "kind": "claim", "text": "...", "passageIds": ["P1"], "runIds": ["R2"] }] }',
  ].join('\n')
}

const SAID_CLAIMS = 14

/** Text written for another gap is another paper's: a new draft never builds on it. */
const ofAnotherGap = (section: { gapId?: string | null }, gap: Gap) =>
  Boolean(section.gapId) && section.gapId !== gap.id

/** The claims of the paper's other sections, newest first, cut short. */
function alreadySaid(db: BetterSQLite3Database, title: string, gap: Gap): string[] {
  const titles = new Map(
    db
      .select({ id: wr_Sections.id, title: wr_Sections.title, gapId: wr_Sections.gapId })
      .from(wr_Sections)
      .all()
      .filter((s) => !ofAnotherGap(s, gap))
      .map((s) => [s.id, s.title]),
  )
  const claims = db.select().from(wr_Claims).orderBy(desc(wr_Claims.updatedAt)).all()
  return claims
    .filter((c) => titles.has(c.sectionId) && !sameTitle(titles.get(c.sectionId) ?? '', title))
    .slice(0, SAID_CLAIMS)
    .map((c) => (c.text.length > 160 ? `${c.text.slice(0, 159)}…` : c.text))
}

/**
 * Agent 7. Writes the paper section by section, from the chosen gap, the confirmed evidence
 * table, the experiment runs, the machine-checked theorems and the venue's sections. Every claim
 * carries the passage, run and proof ids it rests on; ids the model was not shown are dropped, and numbers that trace to nothing become
 * `[VALUE: verify]`. The text stays highlighted as AI text until the researcher accepts it in the
 * editor, and every claim then goes through the checks.
 */
export const draftJob: JobHandler<DraftJobInput> = {
  type: 'writing.draft',
  input: DraftJobInputSchema,
  limits: { maxSteps: 100, maxMs: 3 * 60 * 60_000 },

  async run(ctx, input) {
    const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? { done: [], claimIds: [] }
    const done = new Set(checkpoint.done)
    const claimIds = [...checkpoint.claimIds]

    const gap = (await ctx.ports.ideas.listGaps()).find((g) => g.id === input.gapId)
    if (!gap) throw new Error(`Gap ${input.gapId} was not found. Choose a gap on the Ideas screen.`)
    const [drafter] = ctx.models.forAgent('drafting')
    if (!drafter) throw new Error('No drafting model is assigned')

    const { profile } = loadVenue(ctx.db)
    const venueName = profile.name || projectInfo(ctx.db).venue
    const toWrite = profile.requiredSections.filter(
      (t) => !GENERATED_SECTIONS.some((g) => sameTitle(g, t)),
    )
    const sections = sectionsFor(toWrite, input.request)

    const evidence = await ctx.ports.evidence.getConfirmedTable()
    // An experiment on another gap answers another question, so this paper leaves it out.
    const runs = (await ctx.ports.runs.listRuns()).filter((r) => !r.gapId || r.gapId === gap.id)
    // Only what Lean's kernel accepted. A theorem without a proof is not a result.
    const proofs = ((await ctx.ports.runs.listProofs?.()) ?? []).filter(
      (p) => p.status === 'verified',
    )
    const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined
    const existing = loadManuscript(ctx.db)

    for (const [n, title] of sections.entries()) {
      if (done.has(title)) continue
      ctx.signal.throwIfAborted()
      ctx.progress(`Drafting ${title}`, { done: n, total: sections.length })

      // The passages the model may cite, most relevant first: the best matches for each point of
      // the request, the gap's, the best matches for this section, then the evidence table's. As
      // many as fit go into the prompt. A point that asks for a paper is no use without its text.
      const points = pointsFor(title, sections, input.request)
      const asked: PassageId[] = []
      for (const point of points.slice(0, MAX_SEARCHES)) {
        const found = await ctx.ports.passages.searchPassages({ text: point, limit: 8 })
        asked.push(...found.slice(0, PASSAGES_PER_POINT).map((h) => h.passage.id))
      }
      const hits = await ctx.ports.passages.searchPassages({
        text: `${title}: ${gap.description}`,
        limit: 15,
      })
      const ids = new Set<PassageId>([
        ...asked,
        ...gap.evidence,
        ...hits.map((h) => h.passage.id),
        ...evidence.map((c) => c.passageId),
      ])
      const passages: Passage[] = []
      for (const id of [...ids].slice(0, 60)) {
        const p = await ctx.ports.passages.getPassage(id)
        if (p) passages.push(p)
      }
      const labelled = await draftContext(ctx, {
        section: title,
        brief,
        evidence,
        runs,
        proofs,
        passages,
      })

      const current = existing.find((s) => sameTitle(s.title, title))
      const context = labelled.text
      const prompt = draftPrompt({
        section: title,
        sections: profile.requiredSections,
        venue: venueName,
        gap,
        context,
        previous: input.request && current && !ofAnotherGap(current, gap) ? current.text : '',
        request: points.map((p) => `- ${p}`).join('\n'),
        theorems: proofs.length > 0,
        said: alreadySaid(ctx.db, title, gap),
      })
      const { output } = await retryOnBadShape(
        () =>
          generateText({
            model: drafter.model,
            prompt,
            output: Output.object({ schema: DraftSectionSchema }),
            abortSignal: ctx.signal,
          }),
        { signal: ctx.signal },
      )
      ctx.step()

      const runById = new Map(runs.map((r) => [r.id, r]))
      const passageById = new Map(passages.map((p) => [p.id, p]))
      // A cited passage of the table that was not loaded above: load it for the numbers check.
      for (const b of output.blocks) {
        for (const cited of [...(b.passageIds ?? []), ...labelled.citedIn(b.text)]) {
          const id = labelled.passage(cited)
          if (id && !passageById.has(id)) {
            const p = await ctx.ports.passages.getPassage(id)
            if (p) passageById.set(id, p)
          }
        }
      }
      const claims: {
        id: ClaimId
        text: string
        passageIds: PassageId[]
        runIds: RunId[]
        proofIds: ProofId[]
      }[] = []
      const written = output.blocks.filter((b) => b.text.trim() !== '').slice(0, MAX_BLOCKS)
      const blocks: DraftBlock[] = written.map((b, i) => {
        // Models mix the lists up ("R2" among the passages) or cite in the text ("[P3]"), so
        // every label the block names counts, sorted by what it resolves to.
        const named = [
          ...(b.passageIds ?? []),
          ...(b.runIds ?? []),
          ...(b.proofIds ?? []),
          ...labelled.citedIn(b.text),
        ]
        const passageIds = [
          ...new Set(
            named
              .map((cited) => labelled.passage(cited))
              .filter((id): id is PassageId => id !== undefined && passageById.has(id)),
          ),
        ]
        const cited = [
          ...new Set(
            named.map((c) => labelled.run(c)).filter((id): id is RunId => id !== undefined),
          ),
        ]
        const proofIds = [
          ...new Set(
            named.map((c) => labelled.proof(c)).filter((id): id is ProofId => id !== undefined),
          ),
        ]
        // A block that cites a source states something, so it is a claim whatever its kind says.
        const isClaim =
          b.kind.trim().toLowerCase() === 'claim' ||
          passageIds.length + cited.length + proofIds.length > 0
        if (!isClaim) {
          // Connecting text may not carry numbers: any number in it traces to nothing.
          const prose = labelled.clean(b.text)
          return {
            kind: 'text',
            text: prose.restore(checkNumbersMatch(asClaim(prose.text), [], []).sanitizedText),
          }
        }
        const id = stableClaimId(`${ctx.jobId}:${title}:${i}`)
        const prose = labelled.clean(b.text, { claim: true })
        const text = prose.restore(
          checkNumbersMatch(
            asClaim(prose.text),
            [
              ...passageIds.flatMap((pid) => passageById.get(pid) ?? []),
              ...proofs.filter((p) => proofIds.includes(p.id)).map(statementAsPassage),
            ],
            cited.flatMap((rid) => runById.get(rid) ?? []),
          ).sanitizedText,
        )
        claims.push({ id, text, passageIds, runIds: cited, proofIds })
        return { kind: 'claim', claimId: id, text, passageIds, runIds: cited, proofIds }
      })
      const saved = writeSection(ctx.db, {
        sectionId: current?.id,
        title,
        order: profile.requiredSections.findIndex((t) => sameTitle(t, title)) + 1,
        gapId: gap.id,
        doc: docFromBlocks(blocks),
        claims,
      })
      claimIds.push(...saved.changedClaimIds)
      ctx.audit({
        actor: 'agent',
        action: 'draft.section',
        model: drafter.ref,
        promptHash: sha256(prompt),
        detail: {
          section: title,
          version: saved.version,
          claims: claims.length,
          request: input.request ?? null,
        },
      })
      done.add(title)
      ctx.checkpoint({ done: [...done], claimIds })
      ctx.dataChanged('sections')
      ctx.dataChanged('claims')
    }

    // Every new or changed claim goes through the checks.
    for (const claimId of claimIds) {
      ctx.enqueue(`verify:${claimId}`, {
        module: 'writing',
        type: 'writing.verifyClaim',
        input: { claimId },
      })
    }
    return { sections: sections.length, claims: claimIds.length }
  },
}
