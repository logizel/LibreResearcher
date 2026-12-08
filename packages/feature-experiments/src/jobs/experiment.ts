import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  type ExperimentJobInput,
  ExperimentJobInputSchema,
  type Gap,
  type JobContext,
  type JobHandler,
  type ModelRef,
  type ProgressData,
} from '@libre/contracts'
import { describeModelError, PYTHON_VERSION } from '@libre/core'
import { z } from 'zod'
import {
  draftPrompt,
  draftSetup,
  type HistoryItem,
  proposalPrompt,
  proposeMethod,
  sha256,
} from '../agent'
import {
  bestRun,
  getRunRow,
  getSetup,
  insertDraft,
  insertRun,
  latestReadySetup,
  type RunRow,
  runsOf,
  type SetupRow,
  setupIdFor,
  stableRunId,
  updateSetup,
} from '../db/store'
import { unifiedDiff } from '../diff'
import { envVolume } from '../docker/env'
import { dockerFailed, exitReason, lastErrorLine } from '../docker/sandbox'
import {
  copyTree,
  listTree,
  parseRequirements,
  readFolderSetup,
  sha256File,
  treeHash,
  writeAtomic,
} from '../files'
import {
  DEFAULT_LIMITS,
  JOB_TYPES,
  type SetupProposal,
  SetupProposalSchema,
  type StartInput,
  StartInputSchema,
} from '../protocol'
import { createDockerSandbox, type Sandbox } from '../sandbox'

const ENV_TIMEOUT_MS = 60 * 60_000
const PREPARE_TIMEOUT_MS = 60 * 60_000
const MAX_METRICS_BYTES = 64 * 1024

interface Checkpoint {
  setupId?: string
  pending?: {
    attempt: number
    seq: number
    rationale: string
    method: string
    ref: ModelRef | null
  }
}

/** One run of the sandbox at a time per setup in this process, so run numbers never collide. */
const setupQueues = new Map<string, Promise<unknown>>()
async function exclusive<T>(key: string, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  const before = setupQueues.get(key) ?? Promise.resolve()
  let release!: () => void
  const mine = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = before.then(() => mine)
  setupQueues.set(key, queued)
  try {
    await Promise.race([
      before.catch(() => {}),
      new Promise<never>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    ])
    return await fn()
  } finally {
    release()
    if (setupQueues.get(key) === queued) setupQueues.delete(key)
  }
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Folders of one setup inside the project. */
function layout(projectDir: string, setupId: string) {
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

async function findGap(ctx: JobContext, gapId: string): Promise<Gap> {
  const chosen = await ctx.ports.ideas.getChosenGap()
  if (chosen?.id === gapId) return chosen
  const gap = (await ctx.ports.ideas.listGaps()).find((g) => g.id === gapId)
  if (!gap) throw new Error(`The gap ${gapId} was not found.`)
  return gap
}

/** What decides whether an edited setup may be used. Throws with the reason. */
function checkEdited(value: unknown, original: SetupProposal): SetupProposal {
  const parsed = SetupProposalSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error(`The edited setup is not valid: ${z.prettifyError(parsed.error)}`)
  }
  const edited = parsed.data
  if (edited.gap.id !== original.gap.id) throw new Error('The edited setup is for another gap.')
  if (edited.source !== original.source) throw new Error('The source of a setup cannot be edited.')
  if (JSON.stringify(edited.data) !== JSON.stringify(original.data)) {
    throw new Error('The data cannot be edited here. Change the folder and start again.')
  }
  return { ...edited, requirements: parseRequirements(edited.requirements.join('\n')) }
}

/** Builds the proposal the researcher is asked to approve. Calls a model for an agent draft. */
async function propose(
  ctx: JobContext,
  gap: Gap,
  input: StartInput & { request?: string },
): Promise<{ proposal: SetupProposal; ref: ModelRef | null; promptHash: string | null }> {
  const common = {
    gap: { id: gap.id, description: gap.description },
    python: PYTHON_VERSION,
    limits: { ...DEFAULT_LIMITS },
  }
  if (input.sourceDir) {
    ctx.progress('Reading the setup folder', { experiment: 'Setup' } satisfies ProgressData)
    const folder = await readFolderSetup(input.sourceDir, ctx.signal)
    const notes = [
      ...folder.warnings,
      ...(folder.ignored.length ? [`Left out of the setup: ${folder.ignored.join(', ')}.`] : []),
      'Set the metric and the goal before approving: they decide which run is kept.',
    ].join('\n')
    return {
      proposal: {
        ...common,
        source: 'folder',
        metric: 'score',
        goal: 'maximize',
        requirements: folder.requirements,
        network: { prepare: folder.files['prepare.py'] !== null, runs: false },
        files: folder.files,
        data: folder.data,
        notes,
      },
      ref: null,
      promptHash: null,
    }
  }
  const [agent] = ctx.models.forAgent('experiment')
  if (!agent) throw new Error('No model is assigned to the experiment agent.')
  ctx.progress('Drafting the experiment setup', { experiment: 'Setup' } satisfies ProgressData)
  const prompt = draftPrompt(gap, input.request)
  const draft = await draftSetup(agent.model, prompt, ctx.signal)
  ctx.step()
  return {
    proposal: {
      ...common,
      source: 'agent',
      metric: draft.metric,
      goal: draft.goal,
      requirements: parseRequirements(draft.requirements.join('\n')),
      network: { prepare: draft.prepare !== null, runs: false },
      files: { 'method.py': draft.method, 'eval.py': draft.eval, 'prepare.py': draft.prepare },
      data: { files: [], totalBytes: 0 },
      notes: draft.notes,
    },
    ref: agent.ref,
    promptHash: sha256(prompt),
  }
}

/** Writes the approved files into the project. Safe to repeat: it replaces what is there. */
async function writeLocked(
  ctx: JobContext,
  setup: SetupRow,
  proposal: SetupProposal,
  sourceDir: string | undefined,
) {
  const dirs = layout(ctx.projectDir, setup.id)
  await fsp.rm(dirs.locked, { recursive: true, force: true })
  await writeAtomic(dirs.evalPy, proposal.files['eval.py'])
  if (proposal.files['prepare.py']) await writeAtomic(dirs.preparePy, proposal.files['prepare.py'])
  await writeAtomic(dirs.requirements, proposal.requirements.map((r) => `${r}\n`).join(''))
  await writeAtomic(dirs.abs(dirs.baseline), proposal.files['method.py'])
  if (proposal.source === 'folder') {
    if (!sourceDir) throw new Error('The setup folder is missing from the job.')
    await copyTree(path.join(sourceDir, 'data'), dirs.data, ctx.signal)
    const copied = (await listTree(dirs.data, ctx.signal)).map((e) => ({
      path: `data/${e.path}`,
      bytes: e.bytes,
    }))
    if (JSON.stringify(copied) !== JSON.stringify(proposal.data.files)) {
      throw new Error(
        'The data in the setup folder changed after the setup was proposed. Start again.',
      )
    }
  } else {
    await fsp.mkdir(dirs.data, { recursive: true })
  }
}

async function lockHash(dirs: ReturnType<typeof layout>): Promise<string> {
  const prepare = await fsp.readFile(dirs.preparePy, 'utf8').catch(() => '')
  const requirements = await fsp.readFile(dirs.requirements, 'utf8')
  return sha256(`${prepare}\0${requirements}`)
}

/** Fails when a locked file changed since the setup was locked. `full` also re-hashes the data. */
async function verifyLocked(ctx: JobContext, setup: SetupRow, full: boolean): Promise<void> {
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

/** Runs prepare.py, locks the data and sets up Python. Marks the setup ready. */
async function prepareSetup(ctx: JobContext, sandbox: Sandbox, setup: SetupRow): Promise<SetupRow> {
  const proposal = setup.proposal as SetupProposal
  const dirs = layout(ctx.projectDir, setup.id)
  const progress = (message: string) =>
    ctx.progress(message, { experiment: 'Setup' } satisfies ProgressData)
  await fsp.rm(dirs.setupLog, { force: true })

  await sandbox.ensureImage(ctx.signal, progress)
  progress('Setting up Python and the packages')
  const env = await sandbox.ensureEnv(
    { python: proposal.python, requirements: proposal.requirements },
    {
      jobId: ctx.jobId,
      specDir: dirs.locked,
      dataDir: ctx.dataDir,
      memoryGb: proposal.limits.memoryGb,
      cpus: proposal.limits.cpus,
      timeoutMs: ENV_TIMEOUT_MS,
      logFile: dirs.setupLog,
      signal: ctx.signal,
    },
  )

  if (proposal.files['prepare.py']) {
    progress('Running prepare.py')
    // A crash during an earlier try may have left half the data: start from the approved data.
    if (proposal.source === 'agent') {
      await fsp.rm(dirs.data, { recursive: true, force: true })
      await fsp.mkdir(dirs.data, { recursive: true })
    }
    const result = await sandbox.runScript({
      jobId: ctx.jobId,
      name: `lr-prepare-${setup.id.slice(-24)}`,
      script: '/work/prepare.py',
      mounts: [
        { kind: 'bind', source: dirs.preparePy, target: '/work/prepare.py', readonly: true },
        { kind: 'bind', source: dirs.data, target: '/data', readonly: false },
      ],
      env: { LR_DATA: '/data' },
      envVolume: env.volume,
      network: proposal.network.prepare,
      memoryGb: proposal.limits.memoryGb,
      cpus: proposal.limits.cpus,
      timeoutMs: PREPARE_TIMEOUT_MS,
      logFile: dirs.setupLog,
      signal: ctx.signal,
    })
    const failed = dockerFailed(result)
    if (failed || result.code !== 0 || result.timedOut) {
      const why =
        failed ?? exitReason(result, proposal.limits.memoryGb, PREPARE_TIMEOUT_MS / 60_000)
      throw new Error(
        `prepare.py failed. ${why}${failed ? '' : lastErrorLine(result)} See ${dirs.rel('setup.log')}.`,
      )
    }
  }

  progress('Locking the data and the evaluation')
  const locked = {
    datasetHash: await treeHash(dirs.data, ctx.signal),
    evalScriptHash: await sha256File(dirs.evalPy, ctx.signal),
    lockHash: await lockHash(dirs),
  }
  updateSetup(ctx.db, setup.id, {
    ...locked,
    status: 'ready',
    envHash: env.hash,
    pythonVersion: env.python,
    packages: env.packages,
    error: null,
  })
  ctx.dataChanged('setups')
  ctx.audit({
    actor: 'system',
    action: 'experiment.setup.locked',
    model: null,
    promptHash: null,
    detail: { setupId: setup.id, ...locked, python: env.python },
  })
  const ready = getSetup(ctx.db, setup.id)
  if (!ready) throw new Error('The setup disappeared.')
  return ready
}

interface RunOutcome {
  status: 'succeeded' | 'failed' | 'timed_out'
  error: string | null
  metrics: Record<string, number>
  score: number | null
}

async function readMetrics(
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
async function executeRun(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
  run: { id: string; seq: number; method: string },
): Promise<RunOutcome & { logPath: string; methodPath: string }> {
  const proposal = setup.proposal as SetupProposal
  const dirs = layout(ctx.projectDir, setup.id)
  const runRel = dirs.run(run.seq)
  const runDir = dirs.abs(runRel)
  await fsp.rm(runDir, { recursive: true, force: true })
  const predictions = path.join(runDir, 'predictions')
  const metricsDir = path.join(runDir, 'metrics')
  const emptyDir = path.join(runDir, 'empty')
  await Promise.all(
    [predictions, metricsDir, emptyDir].map((d) => fsp.mkdir(d, { recursive: true })),
  )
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
    score: null,
    ...paths,
  })

  await fsp.appendFile(logFile, '== method.py ==\n')
  const method = await sandbox.runScript({
    ...base,
    name: `lr-method-${run.id.slice(-24)}`,
    script: '/work/method.py',
    mounts: [
      { kind: 'bind', source: methodFile, target: '/work/method.py', readonly: true },
      { kind: 'bind', source: hasPublic ? publicData : emptyDir, target: '/data', readonly: true },
      { kind: 'bind', source: predictions, target: '/out', readonly: false },
    ],
    env: { LR_DATA: '/data', LR_OUTPUT: '/out' },
    network: proposal.network.runs,
  })
  const methodDocker = dockerFailed(method)
  if (methodDocker) return fail('failed', `The sandbox could not start: ${methodDocker}`)
  if (method.timedOut || method.code !== 0) {
    return fail(
      method.timedOut ? 'timed_out' : 'failed',
      `method.py failed. ${exitReason(method, limits.memoryGb, limits.minutesPerRun)}${lastErrorLine(method)}`,
    )
  }

  await fsp.appendFile(logFile, '\n== eval.py ==\n')
  const evaluation = await sandbox.runScript({
    ...base,
    name: `lr-eval-${run.id.slice(-24)}`,
    script: '/work/eval.py',
    mounts: [
      { kind: 'bind', source: dirs.evalPy, target: '/work/eval.py', readonly: true },
      { kind: 'bind', source: dirs.data, target: '/data', readonly: true },
      { kind: 'bind', source: predictions, target: '/predictions', readonly: true },
      { kind: 'bind', source: metricsDir, target: '/metrics', readonly: false },
    ],
    env: { LR_DATA: '/data', LR_PREDICTIONS: '/predictions', LR_METRICS: '/metrics/metrics.json' },
    network: false,
  })
  const evalDocker = dockerFailed(evaluation)
  if (evalDocker) return fail('failed', `The sandbox could not start: ${evalDocker}`)
  if (evaluation.timedOut || evaluation.code !== 0) {
    return fail(
      evaluation.timedOut ? 'timed_out' : 'failed',
      `eval.py failed. ${exitReason(evaluation, limits.memoryGb, limits.minutesPerRun)}${lastErrorLine(evaluation)}`,
    )
  }
  const { metrics, error } = await readMetrics(path.join(metricsDir, 'metrics.json'), setup.metric)
  if (error) return { ...fail('failed', error), metrics }
  return {
    status: 'succeeded',
    error: null,
    metrics,
    score: metrics[setup.metric] ?? null,
    ...paths,
  }
}

function isBetter(score: number, best: number | null, goal: 'maximize' | 'minimize') {
  if (best === null) return true
  return goal === 'maximize' ? score > best : score < best
}

/** Runs a method, stores the run and audits it. The run id makes it safe to repeat. */
async function recordRun(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
  run: {
    id: string
    seq: number
    method: string
    rationale: string
    ref: ModelRef | null
    diff: string
  },
): Promise<RunRow> {
  const existing = getRunRow(ctx.db, run.id)
  if (existing) return existing
  await verifyLocked(ctx, setup, false)
  const startedAt = Date.now()
  const outcome = await executeRun(ctx, sandbox, setup, run)
  ctx.signal.throwIfAborted()
  const best = bestRun(runsOf(ctx.db, setup.id), setup.goal)
  const kept =
    outcome.status === 'succeeded' &&
    outcome.score !== null &&
    isBetter(outcome.score, best?.score ?? null, setup.goal)
  insertRun(ctx.db, {
    id: run.id,
    setupId: setup.id,
    jobId: ctx.jobId,
    seq: run.seq,
    status: outcome.status,
    error: outcome.error,
    rationale: run.rationale,
    proposedBy: run.ref,
    methodDiff: run.diff,
    methodPath: outcome.methodPath,
    metrics: outcome.metrics,
    score: outcome.score,
    kept,
    logPath: outcome.logPath,
    pythonVersion: setup.pythonVersion ?? '',
    packages: setup.packages ?? {},
    startedAt,
    durationMs: Date.now() - startedAt,
  })
  ctx.dataChanged('runs')
  ctx.audit({
    actor: run.ref ? 'agent' : 'system',
    action: 'experiment.run',
    model: run.ref,
    promptHash: null,
    detail: {
      runId: run.id,
      setupId: setup.id,
      seq: run.seq,
      status: outcome.status,
      score: outcome.score,
      kept,
    },
  })
  ctx.step()
  const row = getRunRow(ctx.db, run.id)
  if (!row) throw new Error('The run was not stored.')
  return row
}

/** The baseline, then up to `limits.runs` method changes proposed by the agent. */
async function runLoop(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
  gap: Gap,
  request?: string,
) {
  const proposal = setup.proposal as SetupProposal
  const dirs = layout(ctx.projectDir, setup.id)
  const total = proposal.limits.runs
  const report = (message: string, done: number) =>
    ctx.progress(message, { experiment: message, done, total } satisfies ProgressData)

  await verifyLocked(ctx, setup, true)

  if (runsOf(ctx.db, setup.id).length === 0) {
    report('Running the baseline', 0)
    const baseline = await recordRun(ctx, sandbox, setup, {
      id: stableRunId(setup.id, 'baseline'),
      seq: 0,
      method: await fsp.readFile(dirs.abs(dirs.baseline), 'utf8'),
      rationale: 'Baseline: the method as approved.',
      ref: null,
      diff: '',
    })
    if (baseline.status !== 'succeeded') {
      throw new Error(
        `The baseline failed: ${baseline.error ?? 'no reason'} See ${baseline.logPath}.`,
      )
    }
  }

  const models = ctx.models.forAgent('experiment')
  if (models.length === 0) throw new Error('No model is assigned to the experiment agent.')
  const evalScript = await fsp.readFile(dirs.evalPy, 'utf8')
  const dataFiles = (await listTree(path.join(dirs.data, 'public'), ctx.signal)).map((e) => e.path)

  for (let attempt = 1; attempt <= total; attempt++) {
    ctx.signal.throwIfAborted()
    const id = stableRunId(ctx.jobId, setup.id, String(attempt))
    if (getRunRow(ctx.db, id)) continue

    const rows = runsOf(ctx.db, setup.id)
    const best = bestRun(rows, setup.goal)
    if (!best || best.score === null) {
      // Say why: most often the baseline itself failed, and its error tells the researcher what to fix.
      const baseline = rows.find((r) => r.seq === 0)
      throw new Error(
        `No successful run to start from.${baseline?.error ? ` The baseline failed: ${baseline.error}` : ''}`,
      )
    }
    const bestMethod = await fsp.readFile(dirs.abs(best.methodPath), 'utf8')

    let pending = ctx.getCheckpoint<Checkpoint>()?.pending
    if (pending?.attempt !== attempt) {
      const agent = models[(attempt - 1) % models.length]
      if (!agent) throw new Error('No model is assigned to the experiment agent.')
      report(`Proposing change ${attempt} of ${total}`, attempt - 1)
      const history: HistoryItem[] = rows.map((r) => ({
        seq: r.seq,
        rationale: r.rationale,
        score: r.score,
        kept: r.kept,
        error: r.error,
      }))
      const prompt = proposalPrompt({
        gap,
        request,
        metric: setup.metric,
        goal: setup.goal,
        evalScript,
        dataFiles,
        bestMethod,
        bestScore: best.score,
        history,
        attempt,
        attempts: total,
      })
      let proposed: Awaited<ReturnType<typeof proposeMethod>>
      try {
        proposed = await proposeMethod(agent.model, prompt, ctx.signal)
      } catch (e) {
        ctx.signal.throwIfAborted()
        // The runs so far are logged and scored. A model that cannot answer now (a limit of its
        // plan, say) ends the job there instead of failing it and hiding that work.
        if (attempt === 1) throw e
        const reason = describeModelError(e) ?? (e instanceof Error ? e.message : String(e))
        ctx.audit({
          actor: 'agent',
          action: 'experiment.stopped',
          model: agent.ref,
          promptHash: sha256(prompt),
          detail: { afterChanges: attempt - 1, reason },
        })
        report(`Stopped after ${attempt - 1} of ${total} changes: ${reason}`, attempt - 1)
        return
      }
      ctx.step()
      const seq = Math.max(...rows.map((r) => r.seq)) + 1
      pending = {
        attempt,
        seq,
        rationale: proposed.rationale,
        method: proposed.method,
        ref: agent.ref,
      }
      ctx.checkpoint({ setupId: setup.id, pending } satisfies Checkpoint)
    }

    report(`Running change ${attempt} of ${total}`, attempt - 1)
    const diff = unifiedDiff(
      bestMethod,
      pending.method,
      `method.py (run ${best.seq})`,
      `method.py (run ${pending.seq})`,
    )
    if (!diff || new TextEncoder().encode(pending.method).byteLength > 200_000) {
      // Nothing to run: record why, so the agent does not try it again.
      insertRun(ctx.db, {
        id,
        setupId: setup.id,
        jobId: ctx.jobId,
        seq: pending.seq,
        status: 'failed',
        error: diff
          ? 'The new method.py is larger than 200000 bytes.'
          : 'The new method.py is the same as the best one.',
        rationale: pending.rationale,
        proposedBy: pending.ref,
        methodDiff: diff,
        methodPath: best.methodPath,
        metrics: {},
        score: null,
        kept: false,
        logPath: best.logPath,
        pythonVersion: setup.pythonVersion ?? '',
        packages: setup.packages ?? {},
        startedAt: Date.now(),
        durationMs: 0,
      })
      ctx.dataChanged('runs')
      ctx.step()
      continue
    }
    await recordRun(ctx, sandbox, setup, {
      id,
      seq: pending.seq,
      method: pending.method,
      rationale: pending.rationale,
      ref: pending.ref,
      diff,
    })
  }
  report('Done', total)
}

export interface ExperimentDeps {
  sandbox?: () => Sandbox
}

/**
 * The whole flow. `sourceDir` and `fresh` (always a new setup) come only from the researcher's own
 * start button; another area's job reuses the gap's newest ready setup.
 */
async function runExperiment(
  ctx: JobContext,
  input: { gapId: string; request?: string; sourceDir?: string; fresh: boolean },
  deps: ExperimentDeps,
) {
  const sandbox = (deps.sandbox ?? createDockerSandbox)()
  await sandbox.cleanupJob(ctx.jobId)
  const gap = await findGap(ctx, input.gapId)

  const status = await sandbox.status(ctx.signal)
  if (status.state !== 'ready') {
    throw new Error(
      `Experiments need Docker. ${status.detail ?? ''} Open the Experiments screen to set it up.`.trim(),
    )
  }

  const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? {}
  let setupId = checkpoint.setupId
  if (!setupId && !input.fresh) {
    setupId = latestReadySetup(ctx.db, gap.id)?.id
    // A retry must reuse this setup, and fail with its reason, not draft a new one.
    if (setupId) ctx.checkpoint({ setupId } satisfies Checkpoint)
  }
  if (!setupId) {
    setupId = setupIdFor(ctx.jobId)
    if (!getSetup(ctx.db, setupId)) {
      const { proposal, ref, promptHash } = await propose(ctx, gap, {
        gapId: gap.id,
        sourceDir: input.sourceDir,
        request: input.request,
      })
      insertDraft(ctx.db, { id: setupId, jobId: ctx.jobId, proposal, now: Date.now() })
      ctx.dataChanged('setups')
      ctx.audit({
        actor: ref ? 'agent' : 'researcher',
        action: 'experiment.setup.proposed',
        model: ref,
        promptHash,
        detail: { setupId, source: proposal.source },
      })
    }
    ctx.checkpoint({ setupId } satisfies Checkpoint)
  }

  let setup = getSetup(ctx.db, setupId)
  if (!setup) throw new Error(`The setup ${setupId} was not found.`)

  if (setup.status === 'drafted') {
    const original = setup.proposal as SetupProposal
    const outcome = ctx.approval<unknown>('setup', 'experiment_setup', original)
    if (outcome.status === 'rejected') {
      updateSetup(ctx.db, setup.id, { status: 'rejected', error: outcome.reason ?? null })
      ctx.dataChanged('setups')
      ctx.audit({
        actor: 'researcher',
        action: 'experiment.setup.rejected',
        model: null,
        promptHash: null,
        detail: { setupId, reason: outcome.reason ?? null },
      })
      return { ok: false, setupId }
    }
    const final = outcome.status === 'edited' ? checkEdited(outcome.value, original) : original
    await writeLocked(ctx, setup, final, input.sourceDir)
    updateSetup(ctx.db, setup.id, {
      status: 'approved',
      proposal: final,
      metric: final.metric,
      goal: final.goal,
    })
    ctx.dataChanged('setups')
    ctx.audit({
      actor: 'researcher',
      action: 'experiment.setup.approved',
      model: null,
      promptHash: null,
      detail: { setupId, edited: outcome.status === 'edited' },
    })
    setup = getSetup(ctx.db, setupId) ?? setup
  }

  if (setup.status === 'rejected' || setup.status === 'failed') {
    throw new Error(
      `The setup ${setupId} is ${setup.status}${setup.error ? `: ${setup.error}` : ''}.`,
    )
  }

  const ready = setup
  return exclusive(setupId, ctx.signal, async () => {
    let current = getSetup(ctx.db, ready.id) ?? ready
    if (current.status === 'approved') {
      try {
        current = await prepareSetup(ctx, sandbox, current)
      } catch (e) {
        if (!ctx.signal.aborted) {
          updateSetup(ctx.db, current.id, { error: messageOf(e) })
          ctx.dataChanged('setups')
        }
        throw e
      }
    }
    await runLoop(ctx, sandbox, current, gap, input.request)
    const rows = runsOf(ctx.db, current.id)
    const best = bestRun(rows, current.goal)
    ctx.audit({
      actor: 'system',
      action: 'experiment.done',
      model: null,
      promptHash: null,
      detail: { setupId: current.id, runs: rows.length, best: best?.score ?? null },
    })
    return { ok: true, setupId: current.id, runs: rows.length, best: best?.score ?? null }
  })
}

const LIMITS = { maxSteps: 1000, maxMs: 48 * 60 * 60_000 }

/** Started by other areas, such as a mock reviewer: reuses the gap's locked setup, or drafts one. */
export function createExperimentJob(deps: ExperimentDeps = {}): JobHandler<ExperimentJobInput> {
  return {
    type: JOB_TYPES.experiment,
    input: ExperimentJobInputSchema,
    limits: LIMITS,
    run: (ctx, input) => runExperiment(ctx, { ...input, fresh: false }, deps),
  }
}

/** Started from the Experiments screen: a new setup, from a folder or drafted by the agent. */
export function createStartJob(deps: ExperimentDeps = {}): JobHandler<StartInput> {
  return {
    type: JOB_TYPES.start,
    input: StartInputSchema,
    limits: LIMITS,
    run: (ctx, input) => runExperiment(ctx, { ...input, fresh: true }, deps),
  }
}
