import { createHash } from 'node:crypto'
import { type JobHandler, sharedJob } from '@libre/contracts'
import { retryOnBadShape } from '@libre/core'
import { generateText, Output } from 'ai'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { loadManuscript, loadVenue } from '../db/manuscript'
import { type ReviewPoint, wr_Reviews } from '../db/schema'

export const ReviewInputSchema = z.object({})
export type ReviewInput = z.infer<typeof ReviewInputSchema>

const PointSchema = z.object({
  text: z.string(),
  /** research, experiment or drafting. Loose, as small models write "Research" or "draft". */
  sendTo: z.string(),
  /** For research points: a search query that would find what is missing. */
  query: z.string().nullable().optional(),
})

/** What one reviewer, or the area chair, writes. The job keeps 10 points. */
export const ReviewOutputSchema = z.object({
  summary: z.string(),
  points: z.array(PointSchema),
})

const MAX_POINTS = 10

/** Where a point goes, from what the model wrote. Anything unclear goes back to drafting. */
function routeOf(sendTo: string): ReviewPoint['sendTo'] {
  const word = sendTo.trim().toLowerCase()
  if (word.startsWith('research') || word.startsWith('lit')) return 'research'
  if (word.startsWith('experiment')) return 'experiment'
  return 'drafting'
}

function tidy(out: z.infer<typeof ReviewOutputSchema>) {
  const points = out.points
    .filter((p) => p.text.trim() !== '')
    .slice(0, MAX_POINTS)
    .map((p) => ({
      text: p.text.trim(),
      sendTo: routeOf(p.sendTo),
      query: p.query?.trim() || undefined,
    }))
  return { summary: out.summary.trim(), points }
}

/** What the researcher answers: which points to act on. Approving as it is acts on the chair's. */
export const ActOnSchema = z.object({ pointIds: z.array(z.string()) })

/** Reviewer personas, used when fewer reviewer models are assigned than reviewers wanted. */
const PERSONAS = [
  'an expert in the paper’s methods, strict about evidence and experimental design',
  'an expert in the paper’s field, who knows the related work well',
  'a careful generalist who judges clarity, structure and whether the claims follow',
]

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const ROUTING = [
  'For each weak point, say where it should go:',
  '- "research": missing or weak related work; give a search "query" that would find it;',
  '- "experiment": a missing baseline, ablation or measurement;',
  '- "drafting": unclear writing, structure, or a claim that is stated too strongly.',
]

export function reviewerPrompt(persona: string, criteria: string[], draft: string): string {
  return [
    `You are a peer reviewer for this venue: ${persona}.`,
    'Review the draft below against the venue’s review criteria:',
    ...criteria.map((c) => `- ${c}`),
    '',
    'Be specific: name the section and the claim. Give at most 6 weak points, the most important first.',
    ...ROUTING,
    '',
    '## Draft',
    draft,
    '',
    'Answer with one JSON object:',
    '{ "summary": "...", "points": [{ "text": "...", "sendTo": "research", "query": "..." }] }',
  ].join('\n')
}

export function areaChairPrompt(criteria: string[], draft: string, reviews: string): string {
  return [
    'You are the area chair. Read the draft and the reviews. Write a meta-review: which weak',
    'points matter most for acceptance, merged where reviewers agree, ignoring points that are',
    'wrong about the draft. Give at most 6 points, the most important first.',
    ...ROUTING,
    '',
    'Review criteria:',
    ...criteria.map((c) => `- ${c}`),
    '',
    '## Draft',
    draft,
    '',
    '## Reviews',
    reviews,
    '',
    'Answer with one JSON object:',
    '{ "summary": "...", "points": [{ "text": "...", "sendTo": "drafting" }] }',
  ].join('\n')
}

interface Checkpoint {
  reviewers: number
  chair: boolean
  sent?: string[]
}

/**
 * Agent 8. Several reviewer agents critique the draft against the venue's criteria, then an area
 * chair writes the meta-review. The researcher picks which points to act on; each goes back to the
 * research agents, the experiment agent or drafting.
 */
export const reviewJob: JobHandler<ReviewInput> = {
  type: 'writing.review',
  input: ReviewInputSchema,
  limits: { maxSteps: 40, maxMs: 30 * 60_000 },

  async run(ctx) {
    const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? { reviewers: 0, chair: false }
    const manuscript = loadManuscript(ctx.db).filter((s) => s.text.trim())
    if (manuscript.length === 0) throw new Error('There is no draft to review yet.')
    const draft = manuscript.map((s) => `### ${s.title}\n${s.text}`).join('\n\n')
    const { profile } = loadVenue(ctx.db)
    const models = ctx.models.forAgent('mockReviewer')
    if (models.length === 0) throw new Error('No mock reviewer model is assigned')
    const count = Math.max(3, models.length)

    const save = (
      n: number,
      reviewer: string,
      isAreaChair: boolean,
      out: ReturnType<typeof tidy>,
    ) => {
      const points: ReviewPoint[] = out.points.map((p, i) => ({
        id: `${ctx.jobId}:${n}:${i}`,
        text: p.text,
        sendTo: p.sendTo,
        ...(p.query ? { query: p.query } : {}),
        status: 'open',
      }))
      ctx.db
        .insert(wr_Reviews)
        .values({
          id: `${ctx.jobId}:${n}`,
          jobId: ctx.jobId,
          reviewer,
          isAreaChair,
          summary: out.summary,
          points,
          createdAt: Date.now() + n,
        })
        .onConflictDoNothing()
        .run()
    }

    const written: string[] = []
    for (let n = 0; n < count; n++) {
      const persona = PERSONAS[n % PERSONAS.length] as string
      const m = models[n % models.length]
      if (!m) break
      const name = `Reviewer ${n + 1}`
      if (n < checkpoint.reviewers) {
        const row = ctx.db
          .select()
          .from(wr_Reviews)
          .where(eq(wr_Reviews.id, `${ctx.jobId}:${n}`))
          .get()
        if (row)
          written.push(
            `${name}: ${row.summary}\n${row.points.map((p) => `- ${p.text}`).join('\n')}`,
          )
        continue
      }
      ctx.signal.throwIfAborted()
      ctx.progress(`${name} is reviewing the draft`, { done: n, total: count + 1 })
      const prompt = reviewerPrompt(persona, profile.reviewCriteria, draft)
      const output = tidy(
        (
          await retryOnBadShape(
            () =>
              generateText({
                model: m.model,
                prompt,
                output: Output.object({ schema: ReviewOutputSchema }),
                abortSignal: ctx.signal,
              }),
            { signal: ctx.signal },
          )
        ).output,
      )
      ctx.step()
      save(n, name, false, output)
      written.push(
        `${name}: ${output.summary}\n${output.points.map((p) => `- ${p.text}`).join('\n')}`,
      )
      ctx.audit({
        actor: 'agent',
        action: 'review.written',
        model: m.ref,
        promptHash: sha256(prompt),
        detail: { reviewer: name, points: output.points.length },
      })
      ctx.checkpoint({ reviewers: n + 1, chair: false })
      ctx.dataChanged('reviews')
    }

    const chairId = `${ctx.jobId}:${count}`
    if (!checkpoint.chair) {
      const chair = models[0]
      if (!chair) throw new Error('No mock reviewer model is assigned')
      ctx.progress('The area chair is writing the meta-review', { done: count, total: count + 1 })
      const prompt = areaChairPrompt(profile.reviewCriteria, draft, written.join('\n\n'))
      const output = tidy(
        (
          await retryOnBadShape(
            () =>
              generateText({
                model: chair.model,
                prompt,
                output: Output.object({ schema: ReviewOutputSchema }),
                abortSignal: ctx.signal,
              }),
            { signal: ctx.signal },
          )
        ).output,
      )
      ctx.step()
      save(count, 'Area chair', true, output)
      ctx.audit({
        actor: 'agent',
        action: 'review.meta',
        model: chair.ref,
        promptHash: sha256(prompt),
        detail: { points: output.points.length },
      })
      ctx.checkpoint({ reviewers: count, chair: true })
      ctx.dataChanged('reviews')
    }

    const rows = ctx.db.select().from(wr_Reviews).where(eq(wr_Reviews.jobId, ctx.jobId)).all()
    const all = rows.flatMap((r) => r.points.map((p) => ({ ...p, reviewer: r.reviewer })))
    const chairPoints = rows.find((r) => r.id === chairId)?.points.map((p) => p.id) ?? []
    const outcome = ctx.approval<unknown>('act', 'generic', {
      title: 'Which review points should be acted on?',
      pointIds: chairPoints,
      points: all.map((p) => ({ id: p.id, reviewer: p.reviewer, text: p.text, sendTo: p.sendTo })),
    })
    if (outcome.status === 'rejected') return { sent: 0 }
    const parsed = ActOnSchema.safeParse(outcome.value)
    if (!parsed.success) {
      throw new Error(`The chosen points are not valid: ${z.prettifyError(parsed.error)}`)
    }
    const chosen = new Set(parsed.data.pointIds)
    const picked = all.filter((p) => chosen.has(p.id))

    const gap = await ctx.ports.ideas.getChosenGap()
    const sent: string[] = []
    // Points for drafting go out as one redraft: separate redrafts would run side by side, each
    // from the same old text, and the last one to finish would undo the others.
    const forDrafting = picked.filter((p) => p.sendTo === 'drafting')
    if (forDrafting.length > 0 && !gap) {
      throw new Error('Choose a gap on the Ideas screen before sending points to drafting.')
    }
    if (forDrafting.length > 0 && gap) {
      ctx.enqueue(
        `send:draft:${sha256(forDrafting.map((p) => p.id).join(',')).slice(0, 12)}`,
        sharedJob('writing.draft', {
          gapId: gap.id,
          request: forDrafting.map((p) => `- ${p.text.replace(/\s+/g, ' ')}`).join('\n'),
        }),
      )
      sent.push(...forDrafting.map((p) => p.id))
      ctx.progress(`Sent ${forDrafting.length} point(s) to drafting, as one redraft`)
    }
    for (const [i, p] of picked.entries()) {
      if (p.sendTo === 'drafting') continue
      if (p.sendTo === 'research') {
        const id = `review-${sha256(p.id).slice(0, 8)}`
        ctx.enqueue(
          `send:${p.id}`,
          sharedJob('literature.research', {
            subQuestion: { id, text: p.text },
            queries: [{ subQuestionId: id, text: p.query || p.text.slice(0, 200), synonyms: [] }],
          }),
        )
      } else if (!gap) {
        throw new Error('Choose a gap on the Ideas screen before sending points to experiments.')
      } else {
        ctx.enqueue(
          `send:${p.id}`,
          sharedJob('experiments.experiment', { gapId: gap.id, request: p.text }),
        )
      }
      sent.push(p.id)
      ctx.progress(`Sent point ${i + 1} of ${picked.length} to ${p.sendTo}`)
    }

    // Mark what was sent and what was left, once.
    for (const r of rows) {
      const points = r.points.map((p) => ({
        ...p,
        status: chosen.has(p.id) ? ('sent' as const) : ('dismissed' as const),
      }))
      ctx.db.update(wr_Reviews).set({ points }).where(eq(wr_Reviews.id, r.id)).run()
    }
    ctx.dataChanged('reviews')
    return { sent: sent.length }
  },
}
