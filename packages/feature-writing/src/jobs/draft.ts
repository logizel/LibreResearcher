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
  type RunId,
  SectionIdSchema,
} from '@libre/contracts'
import { retryOnBadShape } from '@libre/core'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import { checkNumbersMatch } from '../checks/numbersMatch'
import { loadManuscript, loadVenue, projectInfo, sameTitle } from '../db/manuscript'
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

export function draftPrompt(opts: {
  section: string
  sections: string[]
  venue: string
  gap: Gap
  context: string
  previous: string
  request?: string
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
    '- "text": connecting prose with no facts, no numbers and no findings: transitions, the plan of',
    '  the section, the research question in your own words.',
    'Never invent an id, a number, a paper or a result. Quote a passage only word for word, inside',
    'double quotes. If the sources do not support something, leave it out.',
    ...(opts.request
      ? ['', 'Revise the section to address these reviewer points:', opts.request]
      : []),
    ...(opts.previous ? ['', '## The current version of this section', opts.previous] : []),
    '',
    opts.context,
    '',
    'Answer with one JSON object:',
    '{ "blocks": [{ "kind": "text", "text": "..." }, { "kind": "claim", "text": "...", "passageIds": ["P1"], "runIds": ["R2"] }] }',
  ].join('\n')
}

/**
 * Agent 7. Writes the paper section by section, from the chosen gap, the confirmed evidence
 * table, the experiment runs and the venue's sections. Every claim carries the passage and run ids
 * it rests on; ids the model was not shown are dropped, and numbers that trace to nothing become
 * `[VALUE: verify]`. The text stays highlighted as AI text until the researcher accepts it in the
 * editor, and every claim then goes through the checks.
 */
export const draftJob: JobHandler<DraftJobInput> = {
  type: 'writing.draft',
  input: DraftJobInputSchema,
  limits: { maxSteps: 100, maxMs: 45 * 60_000 },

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
    const runs = await ctx.ports.runs.listRuns()
    const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined
    const existing = loadManuscript(ctx.db)

    for (const [n, title] of sections.entries()) {
      if (done.has(title)) continue
      ctx.signal.throwIfAborted()
      ctx.progress(`Drafting ${title}`, { done: n, total: sections.length })

      // The passages the model may cite, most relevant first: the gap's, the best matches for
      // this section, then the evidence table's. As many as fit go into the prompt.
      const hits = await ctx.ports.passages.searchPassages({
        text: `${title}: ${gap.description}`,
        limit: 15,
      })
      const ids = new Set<PassageId>([
        ...gap.evidence,
        ...hits.map((h) => h.passage.id),
        ...evidence.map((c) => c.passageId),
      ])
      const passages: Passage[] = []
      for (const id of [...ids].slice(0, 60)) {
        const p = await ctx.ports.passages.getPassage(id)
        if (p) passages.push(p)
      }
      const labelled = await draftContext(ctx, { brief, evidence, runs, passages })

      const current = existing.find((s) => sameTitle(s.title, title))
      const context = labelled.text
      const prompt = draftPrompt({
        section: title,
        sections: profile.requiredSections,
        venue: venueName,
        gap,
        context,
        previous: input.request ? (current?.text ?? '') : '',
        request: input.request,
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
      const claims: { id: ClaimId; text: string; passageIds: PassageId[]; runIds: RunId[] }[] = []
      const written = output.blocks.filter((b) => b.text.trim() !== '').slice(0, MAX_BLOCKS)
      const blocks: DraftBlock[] = written.map((b, i) => {
        if (b.kind.trim().toLowerCase() !== 'claim') {
          // Connecting text may not carry numbers: any number in it traces to nothing.
          const prose = labelled.clean(b.text)
          return {
            kind: 'text',
            text: prose.restore(checkNumbersMatch(asClaim(prose.text), [], []).sanitizedText),
          }
        }
        // Models mix the lists up ("R2" among the passages) or cite in the text ("[P3]"), so
        // every label the block names counts, sorted by what it resolves to.
        const named = [...(b.passageIds ?? []), ...(b.runIds ?? []), ...labelled.citedIn(b.text)]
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
        const id = stableClaimId(`${ctx.jobId}:${title}:${i}`)
        const prose = labelled.clean(b.text, { claim: true })
        const text = prose.restore(
          checkNumbersMatch(
            asClaim(prose.text),
            passageIds.flatMap((pid) => passageById.get(pid) ?? []),
            cited.flatMap((rid) => runById.get(rid) ?? []),
          ).sanitizedText,
        )
        claims.push({ id, text, passageIds, runIds: cited })
        return { kind: 'claim', claimId: id, text, passageIds, runIds: cited }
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
