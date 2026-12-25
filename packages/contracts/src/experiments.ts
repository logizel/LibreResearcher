import { z } from 'zod'
import { GapIdSchema, ProofIdSchema, RunIdSchema } from './ids'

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
  /** The research gap of its experiment. A paper on another gap leaves the run out. */
  gapId: GapIdSchema.optional(),
  methodDiff: z.string(),
  metrics: z.record(z.string(), z.number()),
  /**
   * Every measurement behind `metrics`, one list per metric, one entry per seed. `metrics` holds
   * their means. Left out by an older project, whose runs were measured once.
   */
  samples: z.record(z.string(), z.array(z.number())).optional(),
  kept: z.boolean(),
  /**
   * What the test over the seeds said, in plain English, with the difference and its interval, such
   * as "The difference of -1040 holds up over 5 seeds (95% interval -1100 to -980)."
   */
  verdict: z.string().optional(),
  /** In a comparison: the condition this run measured, with its settings, such as "Adam (lr=0.03)". */
  condition: z.string().optional(),
  /**
   * In a comparison: `result` is a condition's measurement, `tuning` only chose its settings and is
   * never a result. Left out for runs that try to improve one method.
   */
  purpose: z.enum(['tuning', 'result']).optional(),
  /**
   * How the experiment was set up, so the paper can describe its own method: the question, the
   * conditions and the check in words, and the approved scripts, which are what really ran.
   */
  setup: z.object({ summary: z.string(), scripts: z.string() }).optional(),
  logPath: z.string(),
  pythonVersion: z.string(),
  packages: z.record(z.string(), z.string()),
  startedAt: z.number(),
  durationMs: z.number(),
})
export type Run = z.infer<typeof RunSchema>

/**
 * A theorem and what Lean's kernel said about it. `verified` means the kernel accepted the proof of
 * exactly the approved statement, resting on no axiom beyond the standard three. Nothing else.
 */
export const ProofSchema = z.object({
  id: ProofIdSchema,
  /** The Lean statement the researcher approved: definitions, then the theorem without a proof. */
  statement: z.string(),
  /** The theorem's full name in the statement. */
  theorem: z.string(),
  /** sha256 of `statement`. A later change to the statement makes a new proof, never this one. */
  statementHash: z.string(),
  status: z.enum(['checking', 'verified', 'unproven', 'invalid']),
  /** The proof Lean accepted, when verified. */
  proof: z.string().nullable(),
  /** The axioms the theorem rests on, as the kernel found them. */
  axioms: z.array(z.string()),
  /** Why it is not verified, in plain English, or null. */
  reason: z.string().nullable(),
  leanVersion: z.string(),
  mathlibVersion: z.string(),
  attempts: z.number().int(),
  checkedAt: z.number(),
})
export type Proof = z.infer<typeof ProofSchema>
