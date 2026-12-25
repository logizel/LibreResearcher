import { createHash } from 'node:crypto'
import {
  type ArgumentMap,
  type DebateArgument,
  type GapId,
  GapIdSchema,
  type JobHandler,
  type PassageId,
} from '@libre/contracts'
import { assembleContext, describeModelError, isProviderShapeError } from '@libre/core'
import { generateText, NoObjectGeneratedError, Output } from 'ai'
import { z } from 'zod'
import { type DebateRole, type Debater, DebaterSchema, debatePrompt } from '../agents/prompts'
import { readableCitations, shortCite } from '../cite'
import { chooseGap, getStoredGaps, listStoredGaps, saveDebate } from '../db/store'
import type { Novelty } from '../types'
import { loadPassages } from './context'
import { checkNovelty } from './novelty'

export const DebateInputSchema = z.object({ gapIds: z.array(GapIdSchema).min(1).max(5) })
export type DebateInput = z.infer<typeof DebateInputSchema>

/** What the researcher answers: the gap they pick. Approving without one picks the best scored. */
export const ChosenGapSchema = z.object({ gapId: GapIdSchema })

/** What the `chosen_gap` approval shows. */
export interface ChooseGapPayload {
  /** The best-scored gap, picked when the researcher approves as it is. */
  gapId: GapId
  gaps: {
    id: GapId
    kind: string
    description: string
    score: number | null
    /** Whether somebody already did this, and what that rests on. */
    novelty?: { verdict: Novelty['verdict']; summary: string }
  }[]
}

/** Open gaps to debate. More gaps than this are only looked at when others are already answered. */
const DEBATE_OPEN = 3

interface Checkpoint {
  done: GapId[]
  /** Finished novelty checks, so a retry does not search again. */
  novelty?: Record<string, Novelty>
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

function numbered(args: DebateArgument[]): string {
  return args.map((a, i) => `${i + 1}. (${a.role}) ${a.claim}`).join('\n')
}

/** What the debaters are told about earlier work. */
function noveltyText(n: Novelty): string {
  const lines = n.matches.map(
    (m) => `- ${m.cite ?? m.title} (${m.answers} answers it): “${m.quote}” ${m.why}`,
  )
  return ['### Novelty check', n.summary, ...lines].join('\n')
}

/** The novelty check as an argument of the map. An answered gap attacks the case for it. */
function noveltyArgument(gapId: GapId, n: Novelty, hasCase: boolean): DebateArgument {
  return {
    gapId,
    role: 'novelty',
    claim: n.summary,
    supports: n.matches.flatMap((m) => m.passageId ?? []),
    ...(hasCase && (n.verdict === 'answered' || n.verdict === 'partly') ? { attacks: 0 } : {}),
  }
}

/**
 * Agent 5. Each of the strongest gaps is first compared with the researcher's own library and with
 * papers found by searching again (`checkNovelty`). A gap that somebody already answered is shown
 * with the words that answer it, and not debated. For the open ones an advocate argues and a
 * skeptic attacks those arguments. The result is an argument map, not a score. Then the researcher
 * picks the gap (`chosen_gap`).
 */
export const debateJob: JobHandler<DebateInput> = {
  type: 'ideas.debate',
  input: DebateInputSchema,
  limits: { maxSteps: 60, maxMs: 90 * 60_000 },

  async run(ctx, input) {
    const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? { done: [] }
    const done = new Set(checkpoint.done)
    const novelty: Record<string, Novelty> = { ...checkpoint.novelty }
    const gaps = getStoredGaps(ctx.db, input.gapIds)
    if (gaps.length === 0) throw new Error('None of these gaps exists any more')

    const models = ctx.models.forAgent('ideaDebate')
    if (models.length === 0) throw new Error('No idea debate model is assigned')
    const modelFor = (role: DebateRole | 'novelty') => {
      const index = { advocate: 0, skeptic: 1, novelty: 2 }[role] % models.length
      const m = models[index]
      if (!m) throw new Error('No idea debate model is assigned')
      return m
    }
    const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined

    const open = () => gaps.filter((g) => done.has(g.id) && novelty[g.id]?.verdict !== 'answered')
    for (const [n, gap] of gaps.entries()) {
      if (done.has(gap.id)) continue
      if (open().length >= DEBATE_OPEN) break
      ctx.signal.throwIfAborted()
      const where = { done: n, total: gaps.length }
      let check = novelty[gap.id]
      if (!check) {
        ctx.progress(`Has somebody already done this? ${gap.description.slice(0, 80)}`, where)
        const m = modelFor('novelty')
        check = await checkNovelty(ctx, m.model, gap)
        novelty[gap.id] = check
        ctx.audit({
          actor: 'agent',
          action: 'debate.novelty',
          model: m.ref,
          promptHash: null,
          detail: {
            gapId: gap.id,
            verdict: check.verdict,
            summary: check.summary,
            queries: check.queries,
            library: check.library,
            online: check.online,
          },
        })
        ctx.checkpoint({ done: [...done], novelty } satisfies Checkpoint)
      }
      ctx.progress(check.summary, where)
      if (check.verdict === 'answered') {
        // Nothing to debate: the researcher sees the paper and the words that answer it.
        saveDebate(
          ctx.db,
          ctx.jobId,
          { gapId: gap.id, arguments: [noveltyArgument(gap.id, check, false)] },
          check,
        )
        ctx.dataChanged('gaps')
        done.add(gap.id)
        ctx.checkpoint({ done: [...done], novelty } satisfies Checkpoint)
        continue
      }
      ctx.progress(
        `Debating gap ${n + 1} of ${gaps.length}: ${gap.description.slice(0, 80)}`,
        where,
      )

      const passages = await loadPassages(ctx, gap.evidence)
      const shown = new Set(passages.map((p) => p.id))
      const citeByPassage = new Map<string, string>()
      for (const p of passages) {
        const paper = await ctx.ports.papers.getPaper(p.paperId)
        if (paper) citeByPassage.set(p.id, shortCite(paper))
      }
      const args: DebateArgument[] = []
      for (const role of ['advocate', 'skeptic'] as const) {
        const m = modelFor(role)
        const context = assembleContext({ brief, inputs: noveltyText(check), passages })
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

      args.push(noveltyArgument(gap.id, check, args.length > 0))
      const map: ArgumentMap = { gapId: gap.id, arguments: args }
      saveDebate(ctx.db, ctx.jobId, map, check)
      ctx.dataChanged('gaps')
      done.add(gap.id)
      ctx.checkpoint({ done: [...done], novelty } satisfies Checkpoint)
    }

    // The pick is never a gap that somebody already answered, unless every one of them is.
    const looked = gaps.filter((g) => done.has(g.id))
    // One that nobody could check, or that a paper may answer in full, comes after the others.
    const doubt = (g: (typeof gaps)[number]) => {
      const check = novelty[g.id]
      if (check?.verdict === 'answered') return 2
      const open = check && check.verdict !== 'not_checked'
      return open && !check.matches.some((m) => m.answers === 'fully') ? 0 : 1
    }
    const best = [...looked].sort(
      (a, b) => doubt(a) - doubt(b) || (b.score ?? 0) - (a.score ?? 0),
    )[0]
    if (!best) throw new Error('No gap to choose from')
    const payload: ChooseGapPayload = {
      gapId: best.id,
      gaps: looked.map((g) => {
        const check = novelty[g.id]
        return {
          id: g.id,
          kind: g.kind,
          description: g.description,
          score: g.score,
          ...(check ? { novelty: { verdict: check.verdict, summary: check.summary } } : {}),
        }
      }),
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
      ctx.checkpoint({ done: [...done], novelty, chosen: answer.data.gapId })
      ctx.dataChanged('gaps')
    }
    return { chosen: answer.data.gapId }
  },
}
