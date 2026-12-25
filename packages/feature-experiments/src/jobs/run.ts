import fsp from 'node:fs/promises'
import path from 'node:path'
import type { JobContext } from '@libre/contracts'
import { summarize } from '@libre/core'
import { sha256 } from '../agent'
import { type SetupRow, updateSetup } from '../db/store'
import { envVolume } from '../docker/env'
import { dockerFailed, exitReason, lastErrorLine } from '../docker/sandbox'
import { sha256File, treeHash, writeAtomic } from '../files'
import type { SetupProposal } from '../protocol'
import type { Sandbox } from '../sandbox'

// What every run shares, whether the experiment improves one method or compares conditions.

const MAX_METRICS_BYTES = 64 * 1024

/** How an error starts when Docker itself failed: no other script would change that. */
export const NO_SANDBOX = 'The sandbox could not start:'

/** The setup itself does not work: its scripts crash, or its method never learns anything. */
export class SetupProblem extends Error {}

/** A problem of the setup, or of Docker, by what the run's error says. */
export const problemOf = (message: string, runError: string | null) =>
  runError?.startsWith(NO_SANDBOX) ? new Error(message) : new SetupProblem(message)

/** What the setup's check on its own results says, or null when it passes or has none. */
export function failsSanity(
  sanity: SetupProposal['sanity'],
  metrics: Record<string, number>,
): string | null {
  if (!sanity) return null
  const value = metrics[sanity.metric]
  const wanted = `${sanity.metric} ${sanity.op} ${sanity.value}`
  if (value === undefined) return `eval.py did not report ${sanity.metric}, so “${wanted}” is open`
  const ok = sanity.op === '>=' ? value >= sanity.value : value <= sanity.value
  return ok ? null : `${sanity.metric} is ${Number(value.toPrecision(3))}, not ${wanted}`
}

/** `, about 40 min left`, from how long the runs so far took. */
export function timeLeft(durations: number[], remaining: number): string {
  if (durations.length === 0 || remaining <= 0) return ''
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length
  const minutes = Math.ceil((mean * remaining) / 60_000)
  if (minutes < 2) return ''
  return minutes < 90 ? `, about ${minutes} min left` : `, about ${Math.round(minutes / 60)} h left`
}

/** Folders of one setup inside the project. */
export function layout(projectDir: string, setupId: string) {
  const rel = (...parts: string[]) => ['experiments', setupId, ...parts].join('/')
  const abs = (relative: string) => path.join(projectDir, ...relative.split('/'))
  return {
    rel,
    abs,
    root: abs(rel()),
    locked: abs(rel('locked')),
    data: abs(rel('locked', 'data')),
    evalPy: abs(rel('locked', 'eval.py')),
    preparePy: abs(rel('locked', 'prepare.py')),
    requirements: abs(rel('locked', 'requirements.txt')),
    baseline: rel('baseline', 'method.py'),
    setupLog: abs(rel('setup.log')),
    run: (seq: number) => rel('runs', String(seq)),
  }
}

export async function lockHash(dirs: ReturnType<typeof layout>): Promise<string> {
  const prepare = await fsp.readFile(dirs.preparePy, 'utf8').catch(() => '')
  const requirements = await fsp.readFile(dirs.requirements, 'utf8')
  return sha256(`${prepare}\0${requirements}`)
}

/** Fails when a locked file changed since the setup was locked. `full` also re-hashes the data. */
export async function verifyLocked(ctx: JobContext, setup: SetupRow, full: boolean): Promise<void> {
  const dirs = layout(ctx.projectDir, setup.id)
  const problems: string[] = []
  if ((await sha256File(dirs.evalPy, ctx.signal)) !== setup.evalScriptHash) problems.push('eval.py')
  if ((await lockHash(dirs)) !== setup.lockHash) problems.push('prepare.py or requirements.txt')
  if (full && (await treeHash(dirs.data, ctx.signal)) !== setup.datasetHash)
    problems.push('the data')
  if (problems.length > 0) {
    const error = `Locked files changed since the setup was approved: ${problems.join(', ')}. The setup cannot be used.`
    updateSetup(ctx.db, setup.id, { status: 'failed', error })
    ctx.dataChanged('setups')
    throw new Error(error)
  }
}

export interface RunOutcome {
  status: 'succeeded' | 'failed' | 'timed_out'
  error: string | null
  /** The mean of every metric across the seeds. */
  metrics: Record<string, number>
  /** Every measurement: one list per metric, one entry per seed. */
  samples?: Record<string, number[]>
  score: number | null
}

export async function readMetrics(
  file: string,
  metric: string,
): Promise<{ metrics: Record<string, number>; error: string | null }> {
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat) return { metrics: {}, error: 'eval.py wrote no metrics file.' }
  if (stat.size > MAX_METRICS_BYTES) return { metrics: {}, error: 'The metrics file is too large.' }
  let parsed: unknown
  try {
    parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    return { metrics: {}, error: 'The metrics file is not JSON.' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { metrics: {}, error: 'The metrics file is not a JSON object.' }
  }
  const metrics: Record<string, number> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'number' && Number.isFinite(value)) metrics[key] = value
  }
  if (!(metric in metrics))
    return { metrics, error: `eval.py did not report the metric "${metric}".` }
  return { metrics, error: null }
}

/** One run: the method in one container, then eval.py in another that never sees the method. */
export async function executeRun(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
  run: {
    id: string
    seq: number
    method: string
    /** In a comparison: the seeds to use, and which condition and settings to run. */
    seeds?: number[]
    env?: Record<string, string>
  },
): Promise<RunOutcome & { logPath: string; methodPath: string }> {
  const proposal = setup.proposal as SetupProposal
  const dirs = layout(ctx.projectDir, setup.id)
  const runRel = dirs.run(run.seq)
  const runDir = dirs.abs(runRel)
  await fsp.rm(runDir, { recursive: true, force: true })
  const emptyDir = path.join(runDir, 'empty')
  await fsp.mkdir(emptyDir, { recursive: true })
  const methodFile = path.join(runDir, 'method.py')
  await writeAtomic(methodFile, run.method)
  const logFile = path.join(runDir, 'log.txt')
  const paths = { logPath: `${runRel}/log.txt`, methodPath: `${runRel}/method.py` }
  const publicData = path.join(dirs.data, 'public')
  const hasPublic = (await fsp.stat(publicData).catch(() => null))?.isDirectory() ?? false
  const { limits } = proposal
  const timeoutMs = limits.minutesPerRun * 60_000
  const base = {
    jobId: ctx.jobId,
    envVolume: setup.envHash ? envVolume(setup.envHash) : '',
    memoryGb: limits.memoryGb,
    cpus: limits.cpus,
    timeoutMs,
    logFile,
    signal: ctx.signal,
  }
  const fail = (status: RunOutcome['status'], error: string): RunOutcome & typeof paths => ({
    status,
    error,
    metrics: {},
    samples: {},
    score: null,
    ...paths,
  })

  // Every seed is a whole run of its own: the method, then eval.py on what it wrote. One
  // measurement cannot tell a real improvement from luck, so the spread across seeds is the point.
  const samples: Record<string, number[]> = {}
  for (const seed of run.seeds ?? seedsOf(limits)) {
    ctx.signal.throwIfAborted()
    const predictions = seedDir(runDir, seed, limits)
    await fsp.mkdir(predictions, { recursive: true })
    await fsp.appendFile(logFile, `== method.py (seed ${seed}) ==\n`)
    const method = await sandbox.runScript({
      ...base,
      name: `lr-method-${seed}-${run.id.slice(-24)}`,
      script: '/work/method.py',
      mounts: [
        { kind: 'bind', source: methodFile, target: '/work/method.py', readonly: true },
        {
          kind: 'bind',
          source: hasPublic ? publicData : emptyDir,
          target: '/data',
          readonly: true,
        },
        { kind: 'bind', source: predictions, target: '/out', readonly: false },
      ],
      env: { LR_DATA: '/data', LR_OUTPUT: '/out', LR_SEED: String(seed), ...run.env },
      network: proposal.network.runs,
    })
    const methodDocker = dockerFailed(method)
    if (methodDocker) return fail('failed', `${NO_SANDBOX} ${methodDocker}`)
    if (method.timedOut || method.code !== 0) {
      return fail(
        method.timedOut ? 'timed_out' : 'failed',
        `method.py failed on seed ${seed}. ${exitReason(method, limits.memoryGb, limits.minutesPerRun)}${lastErrorLine(method)}`,
      )
    }

    const scored = await evaluate(ctx, sandbox, setup, run, 'validation', seed)
    if (scored.error) return { ...fail(scored.status, scored.error), metrics: scored.metrics }
    for (const [name, value] of Object.entries(scored.metrics)) {
      addSample(samples, name, value)
    }
  }

  const metrics = meanOf(samples)
  return {
    status: 'succeeded',
    error: null,
    metrics,
    samples,
    score: metrics[setup.metric] ?? null,
    ...paths,
  }
}

/** The seeds a method is measured on: 1, 2, … as the setup's `repeats` says. */
export const seedsOf = (limits: SetupProposal['limits']) =>
  Array.from({ length: Math.max(1, limits.repeats ?? 1) }, (_, i) => i + 1)

const once = (limits: SetupProposal['limits'], seed: number) =>
  (limits.repeats ?? 1) <= 1 && seed === 1

/**
 * Where one seed's predictions go. A setup measured once keeps writing to `predictions/`, so a
 * project made before seeds existed still finds the files its runs wrote.
 */
export const seedDir = (runDir: string, seed: number, limits: SetupProposal['limits']) =>
  once(limits, seed)
    ? path.join(runDir, 'predictions')
    : path.join(runDir, `seed-${seed}`, 'predictions')

export function addSample(samples: Record<string, number[]>, name: string, value: number) {
  const list = samples[name] ?? []
  list.push(value)
  samples[name] = list
}

/** The mean of every metric across the seeds. */
export function meanOf(samples: Record<string, number[]>): Record<string, number> {
  const metrics: Record<string, number> = {}
  for (const [name, values] of Object.entries(samples)) {
    const summary = summarize(values)
    if (summary) metrics[name] = summary.mean
  }
  return metrics
}

/** Scores the stored predictions of a run on one split, in a container that never sees the method. */
export async function evaluate(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
  run: { id: string; seq: number },
  split: 'validation' | 'test',
  seed: number,
): Promise<Pick<RunOutcome, 'status' | 'error' | 'metrics'>> {
  const { limits } = setup.proposal as SetupProposal
  const dirs = layout(ctx.projectDir, setup.id)
  const runDir = dirs.abs(dirs.run(run.seq))
  const logFile = path.join(runDir, 'log.txt')
  const metricsBase = split === 'test' ? 'metrics-test' : 'metrics'
  const metricsDir = once(limits, seed)
    ? path.join(runDir, metricsBase)
    : path.join(runDir, `seed-${seed}`, metricsBase)
  await fsp.rm(metricsDir, { recursive: true, force: true })
  await fsp.mkdir(metricsDir, { recursive: true })

  await fsp.appendFile(logFile, `\n== eval.py (${split}, seed ${seed}) ==\n`)
  const result = await sandbox.runScript({
    jobId: ctx.jobId,
    envVolume: setup.envHash ? envVolume(setup.envHash) : '',
    memoryGb: limits.memoryGb,
    cpus: limits.cpus,
    timeoutMs: limits.minutesPerRun * 60_000,
    logFile,
    signal: ctx.signal,
    name: `lr-eval-${split === 'test' ? 'test-' : ''}${seed}-${run.id.slice(-24)}`,
    script: '/work/eval.py',
    mounts: [
      { kind: 'bind', source: dirs.evalPy, target: '/work/eval.py', readonly: true },
      { kind: 'bind', source: dirs.data, target: '/data', readonly: true },
      {
        kind: 'bind',
        source: seedDir(runDir, seed, limits),
        target: '/predictions',
        readonly: true,
      },
      { kind: 'bind', source: metricsDir, target: '/metrics', readonly: false },
    ],
    env: {
      LR_DATA: '/data',
      LR_PREDICTIONS: '/predictions',
      LR_METRICS: '/metrics/metrics.json',
      LR_SPLIT: split,
      LR_SEED: String(seed),
    },
    network: false,
  })
  const docker = dockerFailed(result)
  if (docker) {
    return { status: 'failed', error: `${NO_SANDBOX} ${docker}`, metrics: {} }
  }
  if (result.timedOut || result.code !== 0) {
    return {
      status: result.timedOut ? 'timed_out' : 'failed',
      error: `eval.py failed. ${exitReason(result, limits.memoryGb, limits.minutesPerRun)}${lastErrorLine(result)}`,
      metrics: {},
    }
  }
  const { metrics, error } = await readMetrics(path.join(metricsDir, 'metrics.json'), setup.metric)
  return { status: error ? 'failed' : 'succeeded', error, metrics }
}
