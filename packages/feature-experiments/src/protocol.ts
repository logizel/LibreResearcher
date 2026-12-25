import { GapIdSchema, type ModelRef, type Proof, type Run } from '@libre/contracts'
import { z } from 'zod'

// Shapes shared by the worker and the screens. Zod only: the renderer imports this file.

/** What a run may use. The researcher can change them in the setup approval. */
export const LIMIT_BOUNDS = {
  runs: { min: 1, max: 50 },
  repeats: { min: 1, max: 20 },
  minutesPerRun: { min: 1, max: 240 },
  memoryGb: { min: 1, max: 64 },
  cpus: { min: 1, max: 32 },
} as const

export const DEFAULT_LIMITS = {
  runs: 10,
  repeats: 5,
  minutesPerRun: 30,
  memoryGb: 4,
  cpus: 2,
} as const

const bounded = (key: keyof typeof LIMIT_BOUNDS) =>
  z.number().int().min(LIMIT_BOUNDS[key].min).max(LIMIT_BOUNDS[key].max)

export const LimitsSchema = z.object({
  /** Method changes the agent may try in one experiment job, after the baseline. */
  runs: bounded('runs'),
  /**
   * How many seeds every method is measured on. One measurement cannot tell a real improvement
   * from luck, so a change is kept only if it beats the incumbent over all of them.
   */
  repeats: bounded('repeats').default(DEFAULT_LIMITS.repeats),
  /** Wall-clock limit of each phase of a run (method, then evaluation). */
  minutesPerRun: bounded('minutesPerRun'),
  memoryGb: bounded('memoryGb'),
  cpus: bounded('cpus'),
})
export type Limits = z.infer<typeof LimitsSchema>

export const NetworkSchema = z.object({
  /** May prepare.py reach the internet, such as to download the dataset? */
  prepare: z.boolean(),
  /** May the method reach the internet during a run? Off unless the researcher turns it on. */
  runs: z.boolean(),
})
export type Network = z.infer<typeof NetworkSchema>

/** Larger scripts are refused: a method is code, not data. */
export const MAX_SCRIPT_BYTES = 200_000

const script = z
  .string()
  .min(1)
  .refine((text) => new TextEncoder().encode(text).byteLength <= MAX_SCRIPT_BYTES, {
    message: `must be at most ${MAX_SCRIPT_BYTES} bytes`,
  })

/** A Python version uv can install exactly, such as `3.12.16`. */
export const PythonVersionSchema = z
  .string()
  .regex(/^3\.\d{1,2}\.\d{1,3}$/, 'expected an exact Python version, such as 3.12.16')

/** `name==version`, as in a requirements file. `@libre/core` normalizes and checks it again. */
export const RequirementSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?(\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?==[A-Za-z0-9.+!_-]+$/,
    'expected a pinned package, such as numpy==2.3.5',
  )

export const DataFileSchema = z.object({ path: z.string(), bytes: z.number().int().nonnegative() })
export type DataFile = z.infer<typeof DataFileSchema>

/** The values of one setting to try, such as `{"lr": 0.03}`. */
const SettingSchema = z.record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
export type Setting = z.infer<typeof SettingSchema>

export const MAX_CONDITIONS = 4
export const MAX_SETTINGS = 6

/** One side of a comparison, with the settings that it may be tuned over. */
export const ConditionSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(1000).optional(),
  settings: z.array(SettingSchema).min(1).max(MAX_SETTINGS),
})
export type Condition = z.infer<typeof ConditionSchema>

/** `Adam (lr=0.03, wd=0)`. */
export function conditionLabel(condition: Condition, setting: Setting): string {
  const values = Object.entries(setting).map(([key, value]) => `${key}=${value}`)
  return values.length > 0 ? `${condition.name} (${values.join(', ')})` : condition.name
}

/**
 * What to tell the agent when all its settings are ones that already failed, or null when it tries
 * something new. It names the values that never changed, since one of them is the likely cause.
 */
export function repeatsFailed(conditions: Condition[], failed: Setting[]): string | null {
  const text = (s: Setting) =>
    Object.keys(s)
      .sort()
      .map((key) => `${key}=${s[key]}`)
      .join(', ')
  const known = new Set(failed.map(text).filter(Boolean))
  if (known.size === 0) return null
  if (!conditions.every((c) => c.settings.every((s) => known.has(text(s))))) return null
  const constant = Object.entries(failed[0] ?? {}).filter(([key, value]) =>
    failed.every((s) => s[key] === value),
  )
  const hint = constant.map(([key, value]) => `${key} was ${value} in all of them`).join(', and ')
  return `Every setting is one that already failed: ${[...known].join('; ')}. ${
    hint
      ? `${hint}. A value that never changed is a likely cause: try values 10 and 100 times larger and smaller.`
      : 'Try values far outside this range, or make something else a setting.'
  }`
}

/** What is wrong with a set of conditions, or null. An uneven comparison is no comparison. */
export function conditionsProblem(conditions: Condition[] | undefined): string | null {
  if (!conditions || conditions.length < 2 || conditions.length > MAX_CONDITIONS) {
    return `a comparison needs 2 to ${MAX_CONDITIONS} conditions`
  }
  if (new Set(conditions.map((c) => c.name)).size !== conditions.length) {
    return 'two conditions have the same name'
  }
  if (new Set(conditions.map((c) => c.settings.length)).size !== 1) {
    return 'every condition must get the same number of settings, or the one with more has an advantage'
  }
  return null
}

/** What a run must reach to say anything at all, such as `val_accuracy >= 0.9`. */
export const SanitySchema = z.object({
  metric: z.string().min(1).max(100),
  op: z.enum(['>=', '<=']),
  value: z.number(),
})
export type Sanity = z.infer<typeof SanitySchema>

/**
 * What the researcher approves (`experiment_setup`). An edit sends back the same shape. The files
 * are the full text of each script. `data` lists the dataset the researcher gave; it cannot be
 * edited here, because the files are not in the approval.
 */
export const SetupProposalSchema = z
  .object({
    source: z.enum(['folder', 'agent']),
    gap: z.object({ id: GapIdSchema, description: z.string() }),
    /** The key of the number in the metrics file that decides which run is better. */
    metric: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/, 'letters, digits, _ . - only'),
    goal: z.enum(['maximize', 'minimize']),
    python: PythonVersionSchema,
    requirements: z.array(RequirementSchema).max(200),
    limits: LimitsSchema,
    network: NetworkSchema,
    files: z.object({
      'method.py': script,
      'eval.py': script,
      'prepare.py': script.nullable(),
    }),
    data: z.object({
      files: z.array(DataFileSchema),
      totalBytes: z.number().int().nonnegative(),
    }),
    /** Why the setup looks like this, and anything the researcher should check. */
    notes: z.string().max(10_000),
    /**
     * `improve` (also when left out): the agent changes the method to raise the metric. `compare`:
     * the conditions are measured against each other, to answer a question.
     */
    design: z.enum(['improve', 'compare']).optional(),
    question: z.string().max(2000).optional(),
    conditions: z.array(ConditionSchema).optional(),
    sanity: SanitySchema.optional(),
    /** What a short run of the scripts found, before the researcher was asked. */
    trial: z.object({ ok: z.boolean(), message: z.string() }).optional(),
  })
  .superRefine((setup, ctx) => {
    if (setup.design !== 'compare') return
    const problem = conditionsProblem(setup.conditions)
    if (problem) ctx.addIssue({ code: 'custom', path: ['conditions'], message: problem })
  })
export type SetupProposal = z.infer<typeof SetupProposalSchema>

/**
 * The prefix of a metric measured on the held-out test split, such as `test_accuracy`. It is
 * measured once, after the method was chosen on the validation split.
 */
export const TEST_PREFIX = 'test_'

/**
 * A method that uses randomness but sets its own seed instead of reading LR_SEED. Every seed then
 * runs the same way, the spread looks like zero, and one lucky draw would pass as a sure result.
 */
export function fixesOwnSeed(method: string): boolean {
  if (method.includes('LR_SEED')) return false
  return /\b(random|np\.random|numpy\.random|torch|tensorflow|jax|random_state|shuffle|sample|seed)\b/.test(
    method,
  )
}

/** Whether an eval.py can score the held-out test split on its own. */
export const hasHoldout = (evalScript: string) => evalScript.includes('LR_SPLIT')

export type SetupStatus = 'drafted' | 'approved' | 'ready' | 'rejected' | 'failed'

/** One setup as the screens see it. */
export interface SetupSummary {
  id: string
  gapId: string
  gapDescription: string
  source: 'folder' | 'agent'
  status: SetupStatus
  metric: string
  goal: 'maximize' | 'minimize'
  design?: 'improve' | 'compare'
  question?: string
  limits: Limits
  network: Network
  datasetHash: string | null
  evalScriptHash: string | null
  pythonVersion: string | null
  packages: Record<string, string>
  error: string | null
  createdAt: number
  runs: number
  best: { runId: string; value: number } | null
  /** The best score with its spread over the seeds, such as `0.91 ± 0.01 (5 seeds, …)`. */
  bestText?: string | null
  /** The best run's score on the held-out test split, when the setup has one. */
  test?: number | null
  /** The same, with its spread over the seeds. */
  testText?: string | null
}

export type RunStatus = 'succeeded' | 'failed' | 'timed_out'

/** A run as the screens see it: the contract's `Run`, plus why it ended and who proposed it. */
export interface RunSummary extends Run {
  seq: number
  status: RunStatus
  error: string | null
  rationale: string
  proposedBy: ModelRef | null
  /** Why the loop kept the change or not, from the test over the seeds. */
  verdict?: string
  /** The setup's metric with its spread, such as `0.91 ± 0.01 (5 seeds, …)`. */
  scoreText?: string | null
  /** The same on the held-out test, when it was scored. */
  testText?: string | null
}

export type DockerState = 'ready' | 'missing' | 'stopped' | 'no-permission' | 'unsupported'

export interface DockerStatus {
  state: DockerState
  /** `process.platform` of the worker: decides between the installer and the Linux instructions. */
  platform: string
  /** What went wrong, in words, for every state but `ready`. */
  detail: string | null
  serverVersion: string | null
  /** Linux: `/etc/os-release` `ID`, such as `ubuntu`, so the screen shows that distribution first. */
  distro: string | null
}

export interface GapsAnswer {
  gaps: { id: string; kind: string; description: string }[]
  chosenId: string | null
  /** Why the gaps could not be read, such as the ideas area not being there yet. */
  error: string | null
}

export const StartInputSchema = z.object({
  gapId: GapIdSchema,
  /** A folder with `method.py`, `eval.py` and more. Without one, the agent drafts the setup. */
  sourceDir: z.string().min(1).optional(),
})
export type StartInput = z.infer<typeof StartInputSchema>

export const InstallDockerInputSchema = z.object({
  /** The researcher ticked that they accept the Docker Subscription Service Agreement. */
  acceptLicense: z.literal(true),
})
export type InstallDockerInput = z.infer<typeof InstallDockerInputSchema>

/** Job types of this area that screens start. */
export const JOB_TYPES = {
  start: 'experiments.start',
  experiment: 'experiments.experiment',
  installDocker: 'experiments.installDocker',
  prove: 'experiments.prove',
} as const

/** What the researcher reads, and may edit, before anything is proved (`theorem`). */
export const StatementPayloadSchema = z.object({
  /** Lean: definitions, then the theorem without its proof. */
  statement: z.string().min(1).max(20_000),
  theorem: z.string(),
  /** The sentence the theorem stands for. */
  claim: z.string().nullable(),
  /** What approving means, in plain English. */
  note: z.string(),
  /** The model that wrote the statement from the sentence. Left out when the researcher wrote it. */
  writtenBy: z.string().optional(),
  /** What a model that saw only the Lean text says it means, or null when none could. */
  readBack: z.string().nullable().optional(),
})
export type StatementPayload = z.infer<typeof StatementPayloadSchema>

/** A theorem on the Experiments screen. */
export interface ProofSummary extends Proof {
  claim: string | null
  /** The job that looks, or looked, for the proof. */
  jobId: string
  createdAt: number
}

/** One proof that Lean was asked to check. */
export interface AttemptSummary {
  seq: number
  proof: string
  verified: boolean
  reason: string | null
  errors: string | null
  /** The model that wrote it, or null for the researcher's own proof. */
  proposedBy: ModelRef | null
  durationMs: number
}
