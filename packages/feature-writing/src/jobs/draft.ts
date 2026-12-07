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
  type Run,
  type RunId,
  SectionIdSchema,
} from '@libre/contracts'
import { assembleContext, retryOnBadShape } from '@libre/core'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import { checkNumbersMatch } from '../checks/numbersMatch'
import { loadManuscript, loadVenue, projectInfo, sameTitle } from '../db/manuscript'
import { writeSection } from '../db/sections'
import { type DraftBlock, docFromBlocks } from '../doc'
import { stableClaimId } from '../ids'
import { GENERATED_SECTIONS } from '../venues'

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

function runsText(runs: Run[]): string {
  if (runs.length === 0) return '### Experiment runs\nNone.'
  const lines = runs.map((r) => {
    const metrics = Object.entries(r.metrics)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')
    return `- [${r.id}] ${r.kept ? 'kept' : 'discarded'}; ${metrics}; change: ${r.methodDiff.slice(0, 300)}`
  })
  return `### Experiment runs\n${lines.join('\n')}`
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
    '  cites the passages (pas_...) or experiment runs (run_...) that support it, by their exact',
    '  ids from below. Every number in a claim must appear in a cited passage or run.',
    '- "text": connecting prose with no facts, no numbers and no findings: transitions, the plan of',
    '  the section, the research question in your own words.',
    'Never invent an id, a number, a paper or a result. Quote a passage only word for word, inside',
    'double quotes. If the sources do not support something, leave it out.',
    ...(opts.request ? ['', `Revise the section to address this point: ${opts.request}`] : []),
    ...(opts.previous ? ['', '## The current version of this section', opts.previous] : []),
    '',
    opts.context,
    '',
    'Answer with one JSON object:',
    '{ "blocks": [{ "kind": "text", "text": "..." }, { "kind": "claim", "text": "...", "passageIds": ["pas_..."], "runIds": [] }] }',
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
    // A reviewer's point that names sections redrafts only those; otherwise every section.
    const named = input.request
      ? toWrite.filter((t) => input.request?.toLowerCase().includes(t.toLowerCase()))
      : []
    const sections = named.length > 0 ? named : toWrite

    const evidence = await ctx.ports.evidence.getConfirmedTable()
    const runs = await ctx.ports.runs.listRuns()
    const runIds = new Set(runs.map((r) => r.id))
    const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined
    const evidenceLines = evidence.map(
      (c) => `- ${c.paperId} ${c.column}: ${c.value} [${c.passageId}]`,
    )
    const existing = loadManuscript(ctx.db)

    for (const [n, title] of sections.entries()) {
      if (done.has(title)) continue
      ctx.signal.throwIfAborted()
      ctx.progress(`Drafting ${title}`, { done: n, total: sections.length })

      // The passages the model may cite: the gap's, the evidence table's, and the best matches.
      const ids = new Set<PassageId>([...gap.evidence, ...evidence.map((c) => c.passageId)])
      const hits = await ctx.ports.passages.searchPassages({
        text: `${title}: ${gap.description}`,
        limit: 15,
      })
      for (const h of hits) ids.add(h.passage.id)
      const passages: Passage[] = []
      for (const id of [...ids].slice(0, 60)) {
        const p = await ctx.ports.passages.getPassage(id)
        if (p) passages.push(p)
      }
      const shown = new Set(passages.map((p) => p.id))

      const current = existing.find((s) => sameTitle(s.title, title))
      const context = assembleContext({
        brief,
        inputs: [
          `### Evidence table\n${evidenceLines.join('\n') || 'Empty.'}`,
          runsText(runs),
        ].join('\n\n'),
        passages,
      })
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
      const claims: { id: ClaimId; text: string; passageIds: PassageId[]; runIds: RunId[] }[] = []
      const written = output.blocks.filter((b) => b.text.trim() !== '').slice(0, MAX_BLOCKS)
      const blocks: DraftBlock[] = written.map((b, i) => {
        if (b.kind.trim().toLowerCase() !== 'claim') {
          // Connecting text may not carry numbers: any number in it traces to nothing.
          return { kind: 'text', text: checkNumbersMatch(asClaim(b.text), [], []).sanitizedText }
        }
        const passageIds = (b.passageIds ?? [])
          .map((id) => id.trim())
          .filter((id): id is PassageId => shown.has(id as PassageId))
        const cited = (b.runIds ?? [])
          .map((id) => id.trim())
          .filter((id): id is RunId => runIds.has(id as RunId))
        const id = stableClaimId(`${ctx.jobId}:${title}:${i}`)
        const text = checkNumbersMatch(
          asClaim(b.text),
          passageIds.flatMap((pid) => passageById.get(pid) ?? []),
          cited.flatMap((rid) => runById.get(rid) ?? []),
        ).sanitizedText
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
