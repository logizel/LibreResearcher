import type { JobHandler } from '@libre/contracts'
import { z } from 'zod'
import { exp_DemoItems } from '../db/schema'

const Input = z.object({ label: z.string() })
type Input = z.infer<typeof Input>

/** What the researcher may send back when they edit the proposal. */
const EditedPayload = z.object({ label: z.string() })

/**
 * Walking-skeleton job: ask the researcher, then store one row and audit it. It is a pattern for
 * handlers. After an approval the runner runs the handler again from the top, so everything after
 * `ctx.approval` must be safe to repeat: the row id is the job id, and the checkpoint records that
 * the work is done.
 */
export const experimentsDemoJob: JobHandler<Input> = {
  type: 'experiments.demo',
  input: Input,
  async run(ctx, { label }) {
    ctx.progress('starting')
    const outcome = ctx.approval<unknown>('confirm', 'generic', { label })
    if (outcome.status === 'rejected') return { ok: false }

    if (ctx.getCheckpoint() === null) {
      // An edit is free text from the researcher: check it, and fail if it is wrong. Never fall back
      // to the old value without saying so.
      const edited = outcome.status === 'edited' ? EditedPayload.safeParse(outcome.value) : null
      if (edited && !edited.success) {
        throw new Error(`The edited answer is not valid: ${z.prettifyError(edited.error)}`)
      }
      const finalLabel = edited ? edited.data.label : label
      ctx.db
        .insert(exp_DemoItems)
        .values({ id: ctx.jobId, label: finalLabel, createdAt: Date.now() })
        .onConflictDoNothing()
        .run()
      ctx.audit({
        actor: 'system',
        action: 'demo.done',
        model: null,
        promptHash: null,
        detail: { label: finalLabel },
      })
      ctx.checkpoint({ done: true })
    }
    return { ok: true }
  },
}
