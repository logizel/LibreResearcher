import { createHash } from 'node:crypto'
import {
  type ArgumentMap,
  type DebateArgument,
  type GapId,
  GapIdSchema,
  type JobHandler,
  type Paper,
  type PassageId,
} from '@libre/contracts'
import { assembleContext, describeModelError, isProviderShapeError } from '@libre/core'
import { generateText, NoObjectGeneratedError, Output } from 'ai'
import { z } from 'zod'
import { type DebateRole, type Debater, DebaterSchema, debatePrompt } from '../agents/prompts'
import { readableCitations, shortCite } from '../cite'
import { chooseGap, getStoredGaps, listStoredGaps, saveDebate } from '../db/store'
import { loadPassages } from './context'

export const DebateInputSchema = z.object({ gapIds: z.array(GapIdSchema).min(1).max(5) })
export type DebateInput = z.infer<typeof DebateInputSchema>

/** What the researcher answers: the gap they pick. Approving without one picks the best scored. */
export const ChosenGapSchema = z.object({ gapId: GapIdSchema })

/** What the `chosen_gap` approval shows. */
export interface ChooseGapPayload {
  /** The best-scored gap, picked when the researcher approves as it is. */
  gapId: GapId
  gaps: { id: GapId; kind: string; description: string; score: number | null }[]
}

interface Checkpoint {
  done: GapId[]
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

function numbered(args: DebateArgument[]): string {
  return args.map((a, i) => `${i + 1}. (${a.role}) ${a.claim}`).join('\n')
}

function priorWorkText(papers: Paper[]): string {
  if (papers.length === 0) return '### Papers found by searching again\nNone.'
  const lines = papers.map((p) => {
    const abstract = p.abstract ? ` ${p.abstract.slice(0, 400)}` : ''
    return `- "${p.title}" (${p.year}).${abstract}`
  })
  return `### Papers found by searching again\n${lines.join('\n')}`
}

/**
 * Agent 5. For each of the strongest gaps an advocate argues for it, a skeptic attacks those
 * arguments, and a novelty checker searches the sources again for prior work. The result is an
 * argument map, not a score. Then the researcher picks the gap (`chosen_gap`).
 */
export const debateJob: JobHandler<DebateInput> = {
  type: 'ideas.debate',
  input: DebateInputSchema,
  limits: { maxSteps: 60, maxMs: 30 * 60_000 },

  async run(ctx, input) {
    const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? { done: [] }
    const done = new Set(checkpoint.done)
    const gaps = getStoredGaps(ctx.db, input.gapIds)
    if (gaps.length === 0) throw new Error('None of these gaps exists any more')

    const models = ctx.models.forAgent('ideaDebate')
    if (models.length === 0) throw new Error('No idea debate model is assigned')
    const modelFor = (role: DebateRole) => {
      const index = { advocate: 0, skeptic: 1, novelty: 2 }[role] % models.length
      const m = models[index]
      if (!m) throw new Error('No idea debate model is assigned')
      return m
    }
    const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined

    for (const [n, gap] of gaps.entries()) {
      if (done.has(gap.id)) continue
      ctx.signal.throwIfAborted()
      ctx.progress(`Debating gap ${n + 1} of ${gaps.length}: ${gap.description.slice(0, 80)}`, {
        done: n,
        total: gaps.length,
      })

      const passages = await loadPassages(ctx, gap.evidence)
      const shown = new Set(passages.map((p) => p.id))
      const citeByPassage = new Map<string, string>()
      for (const p of passages) {
        const paper = await ctx.ports.papers.getPaper(p.paperId)
        if (paper) citeByPassage.set(p.id, shortCite(paper))
      }
      let prior: Paper[] = []
      try {
        prior = await ctx.ports.search.searchPapers({ text: gap.description, limit: 10 })
      } catch {
        ctx.signal.throwIfAborted()
        // The sources may be offline. The novelty checker then says it found nothing.
      }

      const args: DebateArgument[] = []
      for (const role of ['advocate', 'skeptic', 'novelty'] as const) {
        const m = modelFor(role)
        const extra = role === 'novelty' ? priorWorkText(prior) : ''
        const context = assembleContext({ brief, inputs: extra, passages })
        const prompt = debatePrompt(role, gap, context, numbered(args))
        // A small model now and then answers in the wrong shape. One more try, then the debate
        // goes on without this debater rather than losing the other gaps' work.
        let output: Debater | undefined
        let failure: string | undefined
        for (let attempt = 0; attempt < 2 && !output; attempt++) {
          try {
            const result = await generateText({
              model: m.model,
              prompt,
              output: Output.object({ schema: DebaterSchema }),
              abortSignal: ctx.signal,
            })
            output = result.output
          } catch (e) {
            const badShape = NoObjectGeneratedError.isInstance(e) || isProviderShapeError(e)
            if (ctx.signal.aborted || !badShape) throw e
            failure = describeModelError(e) ?? (e instanceof Error ? e.message : String(e))
          }
          ctx.step()
        }
        if (!output) {
          ctx.progress(`The ${role} gave no usable answer for this gap; going on without it`)
          ctx.audit({
            actor: 'agent',
            action: `debate.${role}.failed`,
            model: m.ref,
            promptHash: sha256(prompt),
            detail: { gapId: gap.id, reason: failure ?? null },
          })
          continue
        }
        const before = args.length
        const written = output.arguments.filter((a) => a.claim.trim() !== '').slice(0, 6)
        for (const a of written) {
          // `attacks` is the number of an earlier argument as listed (1 = the first).
          const number = Number.parseInt(String(a.attacks ?? ''), 10)
          const target = Number.isInteger(number) ? number - 1 : undefined
          args.push({
            gapId: gap.id,
            role,
            // A debater sometimes pastes a passage id into its claim: show the paper instead.
            claim: readableCitations(a.claim, (id) => citeByPassage.get(id)),
            supports: (a.supports ?? [])
              .map((id) => id.trim())
              .filter((id): id is PassageId => shown.has(id as PassageId)),
            ...(target !== undefined && target >= 0 && target < before ? { attacks: target } : {}),
          })
        }
        ctx.audit({
          actor: 'agent',
          action: `debate.${role}`,
          model: m.ref,
          promptHash: sha256(prompt),
          detail: { gapId: gap.id, arguments: written.length },
        })
      }

      const map: ArgumentMap = { gapId: gap.id, arguments: args }
      saveDebate(
        ctx.db,
        ctx.jobId,
        map,
        prior.map((p) => `${p.title} (${p.year})`),
      )
      ctx.dataChanged('gaps')
      done.add(gap.id)
      ctx.checkpoint({ done: [...done] })
    }

    const best = [...gaps].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0]
    if (!best) throw new Error('No gap to choose from')
    const payload: ChooseGapPayload = {
      gapId: best.id,
      gaps: gaps.map((g) => ({
        id: g.id,
        kind: g.kind,
        description: g.description,
        score: g.score,
      })),
    }
    const outcome = ctx.approval<unknown>('choose', 'chosen_gap', payload)
    if (outcome.status === 'rejected') {
      ctx.audit({
        actor: 'researcher',
        action: 'gap.rejected',
        model: null,
        promptHash: null,
        detail: { reason: outcome.reason ?? null },
      })
      return { chosen: null }
    }
    const answer = ChosenGapSchema.safeParse(outcome.value)
    if (!answer.success) {
      throw new Error(`The chosen gap is not valid: ${z.prettifyError(answer.error)}`)
    }
    const known = new Set(listStoredGaps(ctx.db).map((g) => g.id))
    if (!known.has(answer.data.gapId)) {
      throw new Error(`The chosen gap ${answer.data.gapId} does not exist`)
    }
    if (ctx.getCheckpoint<Checkpoint & { chosen?: GapId }>()?.chosen !== answer.data.gapId) {
      chooseGap(ctx.db, answer.data.gapId, ctx.jobId)
      ctx.audit({
        actor: 'researcher',
        action: 'gap.chosen',
        model: null,
        promptHash: null,
        detail: { gapId: answer.data.gapId },
      })
      ctx.checkpoint({ done: [...done], chosen: answer.data.gapId })
      ctx.dataChanged('gaps')
    }
    return { chosen: answer.data.gapId }
  },
}
