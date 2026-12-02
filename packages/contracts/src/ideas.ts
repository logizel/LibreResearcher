import { z } from 'zod'
import { GapIdSchema, PassageIdSchema } from './ids'
import { ModelRefSchema } from './platform'

export const GapSchema = z.object({
  id: GapIdSchema,
  kind: z.enum(['empty_cell', 'contradiction', 'unexplored_future_work']),
  description: z.string(),
  evidence: z.array(PassageIdSchema),
  proposedBy: ModelRefSchema,
})
export type Gap = z.infer<typeof GapSchema>

export const DebateArgumentSchema = z.object({
  gapId: GapIdSchema,
  role: z.enum(['advocate', 'skeptic', 'novelty']),
  claim: z.string(),
  supports: z.array(PassageIdSchema),
  /** Index of the argument this one attacks, within the same `ArgumentMap.arguments`. */
  attacks: z.number().int().optional(),
})
export type DebateArgument = z.infer<typeof DebateArgumentSchema>

export const ArgumentMapSchema = z.object({
  gapId: GapIdSchema,
  arguments: z.array(DebateArgumentSchema),
})
export type ArgumentMap = z.infer<typeof ArgumentMapSchema>
