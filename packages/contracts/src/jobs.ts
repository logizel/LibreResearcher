import { z } from 'zod'
import { PlannerInputSchema, ResearchInputSchema } from './agents'
import { GapIdSchema } from './ids'
import type { ModuleId } from './module'

/** Run experiments for a gap. The handler reads the gap through `ctx.ports.ideas`. */
export const ExperimentJobInputSchema = z.object({
  gapId: GapIdSchema,
  /** What to look at, such as a reviewer's point. */
  request: z.string().optional(),
})
export type ExperimentJobInput = z.infer<typeof ExperimentJobInputSchema>

/** Draft the paper for a gap. The handler reads the gap through `ctx.ports.ideas`. */
export const DraftJobInputSchema = z.object({
  gapId: GapIdSchema,
  /** What to change, such as a reviewer's point. */
  request: z.string().optional(),
})
export type DraftJobInput = z.infer<typeof DraftJobInputSchema>

/** Jobs that one area starts in another. The key is the job type its owner must use. */
export const sharedJobs = {
  'literature.plan': { module: 'literature', input: PlannerInputSchema },
  'literature.research': { module: 'literature', input: ResearchInputSchema },
  'experiments.experiment': { module: 'experiments', input: ExperimentJobInputSchema },
  'writing.draft': { module: 'writing', input: DraftJobInputSchema },
} as const satisfies Record<string, { module: ModuleId; input: z.ZodType }>

export type SharedJobType = keyof typeof sharedJobs

/**
 * A request to start one of `sharedJobs`, for `ctx.enqueue(key, ...)` in a job or
 * `invoke('jobs:enqueue', ...)` in a screen. A wrong name or input does not compile.
 */
export function sharedJob<T extends SharedJobType>(
  type: T,
  input: z.input<(typeof sharedJobs)[T]['input']>,
): { module: (typeof sharedJobs)[T]['module']; type: T; input: unknown } {
  return { module: sharedJobs[type].module, type, input }
}
