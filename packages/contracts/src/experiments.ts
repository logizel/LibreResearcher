import { z } from 'zod'
import { GapIdSchema, RunIdSchema } from './ids'

export const ExperimentSetupSchema = z.object({
  gapId: GapIdSchema,
  datasetHash: z.string(),
  evalScriptHash: z.string(),
  metric: z.string(),
  locked: z.literal(true),
})
export type ExperimentSetup = z.infer<typeof ExperimentSetupSchema>

export const RunSchema = z.object({
  id: RunIdSchema,
  setupId: z.string(),
  methodDiff: z.string(),
  metrics: z.record(z.string(), z.number()),
  kept: z.boolean(),
  logPath: z.string(),
  pythonVersion: z.string(),
  packages: z.record(z.string(), z.string()),
  startedAt: z.number(),
  durationMs: z.number(),
})
export type Run = z.infer<typeof RunSchema>
