import { createHash } from 'node:crypto'
import {
  type FindGapsJobInput,
  FindGapsJobInputSchema,
  type GapId,
  type JobHandler,
  type ModelRef,
  type PassageId,
} from '@libre/contracts'
import { describeModelError, retryOnBadShape } from '@libre/core'
import { generateText, Output } from 'ai'
import {
  GapReviewsSchema,
  gapFinderPrompt,
  gapReviewPrompt,
  type ProposedGaps,
  ProposedGapsSchema,
} from '../agents/prompts'
import type { GapReview } from '../db/schema'
import { saveGaps } from '../db/store'
import { stableGapId } from '../ids'
import { evidenceContext } from './context'

/**
 * How many of the best-reviewed gaps go on to the idea debate. It debates three that are still
 * open: the others stand in for gaps that turn out to be answered already.
 */
export const DEBATE_TOP = 5

type Proposal = Omit<ProposedGaps['gaps'][number], 'evidence'> & {
  evidence: PassageId[]
  proposedBy: ModelRef
}

interface Checkpoint {
  proposals?: Proposal[]
  saved?: GapId[]
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const messageOf = (e: unknown) =>
  describeModelError(e) ?? (e instanceof Error ? e.message : String(e))

/**
 * Agent 4. Several model families propose gaps in the confirmed evidence table, then each model
 * scores every gap without knowing who proposed it. The best go to the idea debate. No approval:
 * the researcher picks in the debate.
 */
export const findGapsJob: JobHandler<FindGapsJobInput> = {
  type: 'ideas.findGaps',
  input: FindGapsJobInputSchema,
  limits: { maxSteps: 60, maxMs: 90 * 60_000 },

  async run(ctx, input) {
    const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? {}
    const models = ctx.models.forAgent('gapFinder')
    if (models.length === 0) throw new Error('No gap finder model is assigned')

    ctx.progress('Reading the confirmed evidence table')
    const evidence = await evidenceContext(ctx)
    if (evidence.cells === 0) {
      throw new Error(
        'The evidence table has no confirmed cells yet. Confirm it on the Evidence screen first.',
      )
    }

    let proposals = checkpoint.proposals
    if (!proposals) {
      proposals = []
      const failures: string[] = []
      for (const [i, m] of models.entries()) {
        ctx.signal.throwIfAborted()
        ctx.progress(`Gap finder ${i + 1} of ${models.length} is proposing gaps`, {
          done: i,
          total: models.length,
        })
        const prompt = gapFinderPrompt(evidence.text, input.request)
        try {
          const { output } = await retryOnBadShape(
            () =>
              generateText({
                model: m.model,
                prompt,
                output: Output.object({ schema: ProposedGapsSchema }),
                abortSignal: ctx.signal,
              }),
            { signal: ctx.signal },
          )
          const kept = output.gaps
            .map((g) => ({
              ...g,
              description: evidence.readable(g.description),
              evidence: [
                ...new Set(
                  g.evidence
                    .map((cited) => evidence.resolve(cited))
                    .filter((id): id is PassageId => id !== undefined),
                ),
              ],
            }))
            // A gap must stand on at least one passage the model was shown.
            .filter((g) => g.evidence.length > 0)
          proposals.push(...kept.map((g) => ({ ...g, proposedBy: m.ref })))
          ctx.audit({
            actor: 'agent',
            action: 'gaps.proposed',
            model: m.ref,
            promptHash: sha256(prompt),
            detail: { proposed: output.gaps.length, kept: kept.length },
          })
        } catch (e) {
          ctx.signal.throwIfAborted()
          // One model failing leaves the others; all failing fails the job below.
          failures.push(messageOf(e))
          ctx.audit({
            actor: 'agent',
            action: 'gaps.proposal_failed',
            model: m.ref,
            promptHash: sha256(prompt),
            detail: { error: messageOf(e) },
          })
        }
        ctx.step()
      }
      if (proposals.length === 0) {
        // Say why: a model that could not answer (a rate limit, say) is not a table without gaps.
        if (failures.length === models.length) {
          throw new Error(
            models.length === 1
              ? `The gap finder could not answer: ${failures[0]}`
              : `No gap finder could answer. The last error: ${failures[failures.length - 1]}`,
          )
        }
        throw new Error('No gap finder proposed a gap that cites a passage of the evidence table.')
      }
      ctx.checkpoint({ proposals })
    }

    let saved = checkpoint.saved
    if (!saved) {
      // Labels hide who proposed what. The order is shuffled by a hash, the same on every run.
      const order = proposals
        .map((p, i) => ({ p, i, key: sha256(`${ctx.jobId}:${i}`) }))
        .sort((a, b) => a.key.localeCompare(b.key))
      const labelled = order
        .map(
          (o, n) =>
            `G${n + 1} (${o.p.kind}): ${o.p.description} [${o.p.evidence.map(evidence.label).join(', ')}]`,
        )
        .join('\n')
      const reviews = new Map<number, GapReview[]>()
      for (const [i, m] of models.entries()) {
        ctx.signal.throwIfAborted()
        ctx.progress(`Gap finder ${i + 1} of ${models.length} is reviewing the gaps`)
        const prompt = gapReviewPrompt(evidence.text, labelled)
        try {
          const { output } = await retryOnBadShape(
            () =>
              generateText({
                model: m.model,
                prompt,
                output: Output.object({ schema: GapReviewsSchema }),
                abortSignal: ctx.signal,
              }),
            { signal: ctx.signal },
          )
          for (const r of output.reviews) {
            // "G2", "Gap 2" or 2 all mean the second labelled gap.
            const n = Number(String(r.label).replace(/\D/g, '')) - 1
            const target = order[n]
            const score = Number.parseFloat(String(r.score))
            if (!target || !Number.isFinite(score)) continue
            const list = reviews.get(target.i) ?? []
            list.push({
              reviewer: m.ref,
              score: Math.min(5, Math.max(1, score)),
              reason: r.reason?.trim() ?? '',
            })
            reviews.set(target.i, list)
          }
          ctx.audit({
            actor: 'agent',
            action: 'gaps.reviewed',
            model: m.ref,
            promptHash: sha256(prompt),
            detail: { reviews: output.reviews.length },
          })
        } catch (e) {
          ctx.signal.throwIfAborted()
          ctx.audit({
            actor: 'agent',
            action: 'gaps.review_failed',
            model: m.ref,
            promptHash: sha256(prompt),
            detail: { error: messageOf(e) },
          })
        }
        ctx.step()
      }

      const gaps = proposals.map((p, i) => {
        const list = reviews.get(i) ?? []
        const score = list.length ? list.reduce((s, r) => s + r.score, 0) / list.length : null
        return {
          id: stableGapId(`${ctx.jobId}:${i}`),
          kind: p.kind,
          description: p.description,
          evidence: p.evidence,
          proposedBy: p.proposedBy,
          reviews: list,
          score,
        }
      })
      saveGaps(ctx.db, ctx.jobId, gaps)
      ctx.dataChanged('gaps')
      saved = [...gaps].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).map((g) => g.id)
      ctx.checkpoint({ proposals, saved })
    }

    const top = saved.slice(0, DEBATE_TOP)
    ctx.enqueue('debate', { module: 'ideas', type: 'ideas.debate', input: { gapIds: top } })
    return { gaps: saved.length, debated: top }
  },
}
