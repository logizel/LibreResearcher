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

/** One metric measured several times: the mean, the spread, and a 95% interval for the mean. */
export const MetricSummarySchema = z.object({
  /** How many seeds the metric was measured on. */
  n: z.number().int().min(1),
  mean: z.number(),
  /** Sample standard deviation. Zero when the method has no randomness, or n is 1. */
  sd: z.number(),
  /** Null when a single measurement cannot say anything about the spread. */
  ciLow: z.number().nullable(),
  ciHigh: z.number().nullable(),
})
export type MetricSummary = z.infer<typeof MetricSummarySchema>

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
