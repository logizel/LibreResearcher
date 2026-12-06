import { createHash } from 'node:crypto'
import {
  type JobHandler,
  type PlannerInput,
  PlannerInputSchema,
  type PlannerOutput,
  PlannerOutputSchema,
  sharedJob,
} from '@libre/contracts'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import { plannerPrompt } from '../agents/planner'
import { savePlan } from '../db/plans'

interface PlanCheckpoint {
  draft: PlannerOutput
  approved?: boolean
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * Ask the planner model for a brief and queries, then wait for the researcher. The draft goes into
 * the checkpoint before the approval, so the re-run after an answer never calls the model again.
 */
export const planJob: JobHandler<PlannerInput> = {
  type: 'literature.plan',
  input: PlannerInputSchema,
  limits: { maxSteps: 50, maxMs: 10 * 60_000 },

  async run(ctx, input) {
    const checkpoint = ctx.getCheckpoint<PlanCheckpoint>()
    if (checkpoint?.approved) return { ok: true }

    let draft = checkpoint?.draft
    if (!draft) {
      const [planner] = ctx.models.forAgent('planner')
      if (!planner) throw new Error('No planner model is assigned')
      const prompt = plannerPrompt(input)
      ctx.progress('Planning the literature search')

      const result = await generateText({
        model: planner.model,
        prompt,
        output: Output.object({ schema: PlannerOutputSchema }),
        abortSignal: ctx.signal,
      })
      draft = result.output
      if (!draft) throw new Error('The planner returned no plan')
      ctx.step()

      savePlan(ctx.db, { jobId: ctx.jobId, input, output: draft, approved: false })
      ctx.dataChanged('plan')
      ctx.audit({
        actor: 'agent',
        action: 'plan.generated',
        model: planner.ref,
        promptHash: sha256(prompt),
        detail: { subQuestions: draft.subQuestions.length, queries: draft.queries.length },
      })
      ctx.checkpoint({ draft })
    }

    const outcome = ctx.approval<PlannerOutput>('plan', 'plan', draft)
    if (outcome.status === 'rejected') {
      savePlan(ctx.db, { jobId: ctx.jobId, input, output: draft, approved: false })
      ctx.dataChanged('plan')
      ctx.audit({
        actor: 'researcher',
        action: 'plan.rejected',
        model: null,
        promptHash: null,
        detail: { reason: outcome.reason ?? null },
      })
      return { ok: false }
    }

    let final = draft
    if (outcome.status === 'edited') {
      const edited = PlannerOutputSchema.safeParse(outcome.value)
      if (!edited.success) {
        throw new Error(`The edited plan is not valid: ${z.prettifyError(edited.error)}`)
      }
      final = edited.data
    }

    savePlan(ctx.db, { jobId: ctx.jobId, input, output: final, approved: true })
    ctx.dataChanged('plan')
    ctx.audit({
      actor: 'researcher',
      action: 'plan.approved',
      model: null,
      promptHash: null,
      detail: { subQuestions: final.subQuestions.length, queries: final.queries.length },
    })

    for (const subQuestion of final.subQuestions) {
      const queries = final.queries.filter((query) => query.subQuestionId === subQuestion.id)
      ctx.enqueue(
        `research:${subQuestion.id}`,
        sharedJob('literature.research', { subQuestion, queries }),
      )
    }
    ctx.checkpoint({ draft: final, approved: true })
    return { ok: true }
  },
}
