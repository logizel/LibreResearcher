import { GapIdSchema, type ModelRef, type Run } from '@libre/contracts'
import { z } from 'zod'

// Shapes shared by the worker and the screens. Zod only: the renderer imports this file.

/** What a run may use. The researcher can change them in the setup approval. */
export const LIMIT_BOUNDS = {
  runs: { min: 1, max: 50 },
  minutesPerRun: { min: 1, max: 240 },
  memoryGb: { min: 1, max: 64 },
  cpus: { min: 1, max: 32 },
} as const

export const DEFAULT_LIMITS = { runs: 10, minutesPerRun: 30, memoryGb: 4, cpus: 2 } as const

const bounded = (key: keyof typeof LIMIT_BOUNDS) =>
  z.number().int().min(LIMIT_BOUNDS[key].min).max(LIMIT_BOUNDS[key].max)

export const LimitsSchema = z.object({
  /** Method changes the agent may try in one experiment job, after the baseline. */
  runs: bounded('runs'),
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

/**
 * What the researcher approves (`experiment_setup`). An edit sends back the same shape. The files
 * are the full text of each script. `data` lists the dataset the researcher gave; it cannot be
 * edited here, because the files are not in the approval.
 */
export const SetupProposalSchema = z.object({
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
})
export type SetupProposal = z.infer<typeof SetupProposalSchema>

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
}

export type RunStatus = 'succeeded' | 'failed' | 'timed_out'

/** A run as the screens see it: the contract's `Run`, plus why it ended and who proposed it. */
export interface RunSummary extends Run {
  seq: number
  status: RunStatus
  error: string | null
  rationale: string
  proposedBy: ModelRef | null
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
} as const
