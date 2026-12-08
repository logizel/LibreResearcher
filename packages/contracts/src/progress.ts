import { z } from 'zod'
import { PaperIdSchema } from './ids'
import { SourceIdSchema } from './literature'

/**
 * What a job may put in `ctx.progress(message, data)` so the Jobs screen can show which source,
 * which paper or which experiment it works on, and how far it has got. Every field is optional.
 * Other fields are allowed and ignored by the screen.
 *
 * ```ts
 * ctx.progress('Searching arXiv', { source: 'arxiv', done: 3, total: 8 } satisfies ProgressData)
 * ```
 */
export const ProgressDataSchema = z.object({
  /** The scholarly source the job is searching or reading. */
  source: SourceIdSchema.optional(),
  /** The paper the job is working on. */
  paper: z.object({ id: PaperIdSchema.optional(), title: z.string() }).optional(),
  /** The experiment or run the job is working on, in words. */
  experiment: z.string().optional(),
  /** Units done so far, such as papers. Shown with `total` as "3 of 8". */
  done: z.number().int().nonnegative().optional(),
  /** All units, such as papers. */
  total: z.number().int().nonnegative().optional(),
  /**
   * The text a model has written so far, for an answer that streams in. Send the whole text each
   * time, not the new part, under the same message; the screens keep only the newest one.
   */
  draft: z.string().optional(),
})
export type ProgressData = z.infer<typeof ProgressDataSchema>
