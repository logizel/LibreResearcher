import fsp from 'node:fs/promises'
import path from 'node:path'
import type { JobContext, ProgressData } from '@libre/contracts'
import { tail } from '../docker/cli'
import type { ExecResult } from '../docker/exec'
import { dockerFailed, exitReason } from '../docker/sandbox'
import { writeAtomic } from '../files'
import type { SetupProposal } from '../protocol'
import type { Sandbox } from '../sandbox'
import { NO_SANDBOX, readMetrics } from './run'

/** How long each script may take in the trial. With LR_TRIAL set it should need far less. */
const TRIAL_MINUTES = 3
const TRIAL_MS = TRIAL_MINUTES * 60_000
const ENV_MS = 20 * 60_000

/**
 * The packages that a trial may install before the researcher approved anything. They are fetched
 * from PyPI as wheels, which runs none of their code, but a name that a model made up could still
 * be somebody's trap. A setup with any other package is shown without a trial.
 */
const KNOWN_PACKAGES = new Set(
  `numpy scipy pandas scikit-learn torch statsmodels networkx sympy matplotlib joblib tqdm numba
   jax jaxlib flax optax xgboost lightgbm einops autograd polars pyarrow h5py scikit-image pillow
   gensim nltk biopython ase qutip cvxpy mpmath transformers datasets tokenizers`.split(/\s+/),
)

export type TrialResult =
  | { outcome: 'passed' }
  /** `problem` is for the agent: which script, what happened and the end of its error output. */
  | { outcome: 'failed'; problem: string; timedOut: boolean }
  | { outcome: 'skipped'; reason: string }

const OFFLINE =
  /name resolution|name or service not known|getaddrinfo|network is unreachable|connectionerror|urlopen error|failed to resolve|no address associated|nodename nor servname|max retries exceeded/i

/**
 * Runs a draft once from start to end, small, before the researcher is asked about it. The
 * scripts get no network at all, minutes instead of hours, and a folder that is thrown away.
 * What it finds is whether they work, never a result.
 */
export async function tryDraft(
  ctx: JobContext,
  sandbox: Sandbox,
  proposal: SetupProposal,
  name: string,
): Promise<TrialResult> {
  const unknown = proposal.requirements
    .map((r) => (r.split(/[[=]/)[0] ?? '').toLowerCase().replace(/[-_.]+/g, '-'))
    .filter((r) => !KNOWN_PACKAGES.has(r))
  if (unknown.length > 0) {
    return {
      outcome: 'skipped',
      reason: `The scripts were not tried. They need ${unknown.join(', ')}, and the app installs only well-known packages before you approve.`,
    }
  }

  const root = path.join(ctx.projectDir, 'experiments', 'trials', name)
  await fsp.rm(root, { recursive: true, force: true })
  try {
    return await runTrial(ctx, sandbox, proposal, root, name)
  } finally {
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {})
  }
}

async function runTrial(
  ctx: JobContext,
  sandbox: Sandbox,
  proposal: SetupProposal,
  root: string,
  name: string,
): Promise<TrialResult> {
  const { limits, files } = proposal
  const at = (...parts: string[]) => path.join(root, ...parts)
  const logFile = at('log.txt')
  for (const dir of ['spec', 'data/public', 'empty']) await fsp.mkdir(at(dir), { recursive: true })
  await writeAtomic(
    at('spec', 'requirements.txt'),
    proposal.requirements.map((r) => `${r}\n`).join(''),
  )
  for (const [file, text] of Object.entries(files)) {
    if (text !== null) await writeAtomic(at(file), text)
  }

  await sandbox.ensureImage(ctx.signal, (message) =>
    ctx.progress(message, { experiment: 'Setup' } satisfies ProgressData),
  )
  let volume: string
  try {
    const env = await sandbox.ensureEnv(
      { python: proposal.python, requirements: proposal.requirements },
      {
        jobId: ctx.jobId,
        specDir: at('spec'),
        dataDir: ctx.dataDir,
        memoryGb: limits.memoryGb,
        cpus: limits.cpus,
        timeoutMs: ENV_MS,
        logFile,
        signal: ctx.signal,
      },
    )
    volume = env.volume
  } catch (e) {
    ctx.signal.throwIfAborted()
    const message = e instanceof Error ? e.message : String(e)
    // A version that does not exist is the agent's to repair. Docker or the internet is not.
    if (!/no solution found|no matching distribution|no version of|unsatisfiable/i.test(message))
      throw e
    return { outcome: 'failed', timedOut: false, problem: message.slice(-2000) }
  }

  const run = (script: string, mounts: [string, string, boolean][], env: Record<string, string>) =>
    sandbox.runScript({
      jobId: ctx.jobId,
      name: `lr-trial-${script.replace('.py', '')}-${name}`,
      script: `/work/${script}`,
      mounts: [[at(script), `/work/${script}`, true] as [string, string, boolean], ...mounts].map(
        ([source, target, readonly]) => ({ kind: 'bind' as const, source, target, readonly }),
      ),
      env: { ...env, LR_TRIAL: '1' },
      envVolume: volume,
      network: false,
      memoryGb: limits.memoryGb,
      cpus: limits.cpus,
      timeoutMs: TRIAL_MS,
      logFile,
      signal: ctx.signal,
    })
  const problemIn = (what: string, result: ExecResult): TrialResult | null => {
    const docker = dockerFailed(result)
    if (docker) throw new Error(`${NO_SANDBOX} ${docker}`)
    if (result.code === 0 && !result.timedOut) return null
    const hint = result.timedOut
      ? ' With LR_TRIAL=1 it must do only a few steps.'
      : `\n${tail(result.stderr).slice(-3000)}`
    return {
      outcome: 'failed',
      timedOut: result.timedOut,
      problem: `${what} failed in a short trial. ${exitReason(result, limits.memoryGb, TRIAL_MINUTES)}${hint}`,
    }
  }

  if (files['prepare.py']) {
    const result = await run('prepare.py', [[at('data'), '/data', false]], { LR_DATA: '/data' })
    const problem = problemIn('prepare.py', result)
    if (problem) {
      if (!result.timedOut && !OFFLINE.test(result.stderr)) return problem
      return {
        outcome: 'skipped',
        reason:
          'The scripts were not tried. prepare.py needs the internet, and nothing the agent wrote may reach it before you approve.',
      }
    }
  }

  const conditions = proposal.conditions ?? [null]
  for (const [i, condition] of conditions.entries()) {
    ctx.signal.throwIfAborted()
    const label = condition ? ` for the condition "${condition.name}"` : ''
    const out = at(`out-${i}`)
    const metrics = at(`metrics-${i}`)
    await fsp.mkdir(out, { recursive: true })
    await fsp.mkdir(metrics, { recursive: true })
    const hasPublic = await fsp.stat(at('data', 'public')).catch(() => null)
    const method = await run(
      'method.py',
      [
        [hasPublic ? at('data', 'public') : at('empty'), '/data', true],
        [out, '/out', false],
      ],
      {
        LR_DATA: '/data',
        LR_OUTPUT: '/out',
        LR_SEED: '1',
        ...(condition
          ? {
              LR_CONDITION: condition.name,
              LR_SETTING: JSON.stringify(condition.settings[0] ?? {}),
            }
          : {}),
      },
    )
    const methodProblem = problemIn(`method.py${label}`, method)
    if (methodProblem) return methodProblem

    const scored = await run(
      'eval.py',
      [
        [at('data'), '/data', true],
        [out, '/predictions', true],
        [metrics, '/metrics', false],
      ],
      {
        LR_DATA: '/data',
        LR_PREDICTIONS: '/predictions',
        LR_METRICS: '/metrics/metrics.json',
        LR_SPLIT: 'validation',
        LR_SEED: '1',
      },
    )
    const evalProblem = problemIn(`eval.py${label}`, scored)
    if (evalProblem) return evalProblem
    for (const metric of new Set([proposal.metric, proposal.sanity?.metric ?? proposal.metric])) {
      const read = await readMetrics(path.join(metrics, 'metrics.json'), metric)
      if (read.error) {
        return { outcome: 'failed', timedOut: false, problem: `${read.error} (in a short trial)` }
      }
    }
  }
  return { outcome: 'passed' }
}
