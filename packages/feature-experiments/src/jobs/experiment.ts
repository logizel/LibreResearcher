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
import {
  describeModelError,
  describeSummary,
  PYTHON_VERSION,
  separates,
  summarize,
} from '@libre/core'
import { z } from 'zod'
import {
  askForDraft,
  draftPrompt,
  type HistoryItem,
  proposalPrompt,
  proposeMethod,
  readDraft,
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
  updateRunMetrics,
  updateSetup,
} from '../db/store'
import { unifiedDiff } from '../diff'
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
import { knownSetups } from '../known'
import {
  DEFAULT_LIMITS,
  fixesOwnSeed,
  hasHoldout,
  JOB_TYPES,
  repeatsFailed,
  type Setting,
  type SetupProposal,
  SetupProposalSchema,
  type StartInput,
  StartInputSchema,
  TEST_PREFIX,
} from '../protocol'
import { createDockerSandbox, type Sandbox } from '../sandbox'
import { runComparison, writeVerdicts } from './compare'
import {
  addSample,
  evaluate,
  executeRun,
  failsSanity,
  layout,
  lockHash,
  meanOf,
  problemOf,
  type RunOutcome,
  SetupProblem,
  seedsOf,
  timeLeft,
  verifyLocked,
} from './run'
import { tryDraft } from './trial'

const ENV_TIMEOUT_MS = 60 * 60_000
const PREPARE_TIMEOUT_MS = 60 * 60_000
/** How often the agent may write a setup again before it is shown, when its trial crashes. */
const TRIAL_TRIES = 3
/** How often an approved setup that turns out not to work is written again. */
const SETUP_ROUNDS = 5

interface Checkpoint {
  setupId?: string
  /** The agent's reason to set nothing up, so a retry does not ask again. */
  declined?: string
  /** Why no draft worked, so a retry of the job does not start over. */
  gaveUp?: string
  /** 1 for the first setup of this job, 2 for the one written after that failed. */
  round?: number
  /** The approved setup that did not work, which the next draft must repair. */
  broken?: Broken
  /** The settings of every comparison of this job in which nothing worked. */
  failedSettings?: Setting[]
  /** Drafts of this round whose trial crashed. */
  tries?: { count: number; last: Broken }
  pending?: {
    attempt: number
    seq: number
    rationale: string
    method: string
    ref: ModelRef | null
  }
}

/** Scripts that did not work, and what went wrong. */
export interface Broken {
  problem: string
  scripts: string
}

/** Changes a part of the checkpoint and keeps the rest. */
const save = (ctx: JobContext, patch: Partial<Checkpoint>) =>
  ctx.checkpoint({ ...(ctx.getCheckpoint<Checkpoint>() ?? {}), ...patch } satisfies Checkpoint)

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

/** What an approval says about an eval.py that cannot score a test split. */
const FIXED_SEED =
  'method.py uses randomness but does not read LR_SEED. Every seed would then run the same way, so the loop could not measure the spread, and changes that fix their own seed are not kept.'

const NO_HOLDOUT =
  'There is no held-out test: eval.py does not read LR_SPLIT. The best score is then chosen and reported on the same data, so it looks better than it is.'

const declinedError = (reason: string) =>
  new Error(`No experiment was set up. The agent says this gap cannot be tested here: ${reason}`)

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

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
  sandbox: Sandbox,
  gap: Gap,
  input: StartInput & { request?: string },
): Promise<
  | { proposal: SetupProposal; ref: ModelRef | null; promptHash: string | null }
  | { cannot: string; ref: ModelRef; promptHash: string }
> {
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
      ...(hasHoldout(folder.files['eval.py']) ? [] : [NO_HOLDOUT]),
      ...(fixesOwnSeed(folder.files['method.py']) ? [FIXED_SEED] : []),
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
  const progress = (message: string) =>
    ctx.progress(message, { experiment: 'Setup' } satisfies ProgressData)
  const { broken, round = 1, failedSettings = [] } = ctx.getCheckpoint<Checkpoint>() ?? {}

  const known = await knownSetups(ctx.ports, gap, ctx.signal)

  // The agent's code runs before the researcher is asked, in the locked sandbox: without network,
  // for minutes. Most first drafts crash, and the researcher cannot see that by reading them.
  for (;;) {
    const tries = ctx.getCheckpoint<Checkpoint>()?.tries
    const count = (tries?.count ?? 0) + 1
    if (tries && count > TRIAL_TRIES) {
      const error = `No experiment was set up. The agent wrote its scripts ${TRIAL_TRIES} times, and each time the trial failed. The last reason: ${tries.last.problem}`
      save(ctx, { gaveUp: error })
      throw new Error(error)
    }
    progress(
      count === 1
        ? 'Drafting the experiment setup'
        : `Repairing the setup (try ${count} of ${TRIAL_TRIES}): ${oneLine(tries?.last.problem)}`,
    )
    const prompt = draftPrompt(gap, input.request, tries?.last ?? broken, known)
    const promptHash = sha256(prompt)
    const answer = await askForDraft(agent.model, prompt, ctx.signal)
    ctx.step()

    const again = (problem: string, scripts: string) => {
      ctx.audit({
        actor: 'system',
        action: 'experiment.trial.failed',
        model: agent.ref,
        promptHash,
        detail: { round, try: count, problem: problem.slice(0, 1000) },
      })
      save(ctx, { tries: { count, last: { problem, scripts } } })
    }
    let proposal: SetupProposal
    try {
      const draft = readDraft(answer)
      if ('cannot' in draft) return { cannot: draft.cannot, ref: agent.ref, promptHash }
      const repeated = draft.conditions && repeatsFailed(draft.conditions, failedSettings)
      if (repeated && count < TRIAL_TRIES) {
        again(repeated, JSON.stringify(answer, null, 2))
        continue
      }
      const sameAsCheck = draft.conditions && draft.sanity?.metric === draft.metric
      if (sameAsCheck && !tries) {
        again(
          `The metric that decides is “${draft.metric}”, the same one that only checks whether a run worked. The question is: “${draft.question ?? gap.description}” Set "metric" and "goal" to the quantity this question asks about, one that eval.py reports, and keep “${draft.metric}” in "sanity". Keep it only if the question is about ${draft.metric} itself.`,
          JSON.stringify(answer, null, 2),
        )
        continue
      }
      proposal = SetupProposalSchema.parse({
        ...common,
        source: 'agent',
        metric: draft.metric,
        goal: draft.goal,
        requirements: parseRequirements(draft.requirements.join('\n')),
        network: { prepare: draft.prepare !== null, runs: false },
        files: { 'method.py': draft.method, 'eval.py': draft.eval, 'prepare.py': draft.prepare },
        data: { files: [], totalBytes: 0 },
        notes: [
          ...(broken
            ? [
                `This is setup ${round} of at most ${SETUP_ROUNDS}. The one before did not work: ${oneLine(broken.problem)}`,
              ]
            : []),
          draft.notes,
          ...(sameAsCheck
            ? [
                `Check that “${draft.metric}” is what the question asks about: it decides the comparison, and it is also the check that a run worked.`,
              ]
            : []),
          ...(hasHoldout(draft.eval) ? [] : [NO_HOLDOUT]),
          ...(fixesOwnSeed(draft.method) ? [FIXED_SEED] : []),
        ]
          .join('\n')
          .slice(0, 10_000),
        ...(draft.sanity ? { sanity: draft.sanity } : {}),
        ...(draft.conditions
          ? { design: 'compare', question: draft.question, conditions: draft.conditions }
          : {}),
      } satisfies SetupProposal)
    } catch (e) {
      const problem = e instanceof z.ZodError ? z.prettifyError(e) : messageOf(e)
      again(`The answer could not be used: ${problem}`, JSON.stringify(answer, null, 2))
      continue
    }

    progress('Trying the scripts in the sandbox, without internet')
    const trial = await tryDraft(
      ctx,
      sandbox,
      proposal,
      `${ctx.jobId.slice(-12)}-${round}-${count}`,
    )
    ctx.step()
    if (trial.outcome === 'failed' && !(trial.timedOut && count === TRIAL_TRIES)) {
      again(trial.problem, scriptsOf(proposal))
      continue
    }
    return {
      proposal: {
        ...proposal,
        trial:
          trial.outcome === 'passed'
            ? { ok: true, message: 'The scripts ran from start to end in a short trial.' }
            : {
                ok: false,
                message: trial.outcome === 'skipped' ? trial.reason : trial.problem.slice(0, 1000),
              },
      },
      ref: agent.ref,
      promptHash,
    }
  }
}

const oneLine = (text = '') => text.replace(/\s+/g, ' ').trim().slice(0, 300)

/** The scripts as the agent sees them when it repairs them. */
const scriptsOf = (p: SetupProposal) =>
  Object.entries(p.files)
    .filter(([, text]) => text !== null)
    .map(([name, text]) => `${name}:\n\`\`\`python\n${text}\n\`\`\``)
    .concat(`requirements: ${p.requirements.join(', ') || 'none'}`)
    .concat(p.conditions ? `conditions: ${JSON.stringify(p.conditions)}` : [])
    .join('\n\n')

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
      const message = `prepare.py failed. ${why}${failed ? '' : lastErrorLine(result)} See ${dirs.rel('setup.log')}.`
      throw failed ? new Error(message) : new SetupProblem(message)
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

/**
 * The held-out test: scores the baseline and the best run on the test split, after every change was
 * chosen on the validation split. It uses the predictions the runs already wrote. The results are
 * stored next to the run's other metrics as `test_<name>`, and the agent never sees them.
 */
async function runHeldOutTest(ctx: JobContext, sandbox: Sandbox, setup: SetupRow): Promise<void> {
  const compared = (setup.proposal as SetupProposal).design === 'compare'
  const dirs = layout(ctx.projectDir, setup.id)
  if (!hasHoldout(await fsp.readFile(dirs.evalPy, 'utf8'))) return
  const rows = runsOf(ctx.db, setup.id)
  const best = bestRun(rows, setup.goal)
  const baseline = rows.find((r) => r.seq === 0 && r.status === 'succeeded')
  const key = `${TEST_PREFIX}${setup.metric}`
  // Of a comparison, every condition is a result, so every one is scored.
  const wanted = compared
    ? rows.filter((r) => r.purpose === 'result' && r.status === 'succeeded')
    : [baseline, best]
  const todo = [...new Set(wanted)].filter((r): r is RunRow => !!r && !(key in r.metrics))
  if (todo.length === 0) return

  await verifyLocked(ctx, setup, true)
  for (const row of todo) {
    ctx.signal.throwIfAborted()
    ctx.progress(`Scoring run ${row.seq} on the held-out test data`, {
      experiment: 'Held-out test',
    } satisfies ProgressData)
    const limits = (setup.proposal as SetupProposal).limits
    const samples: Record<string, number[]> = {}
    let error: string | null = null
    for (const seed of seedsOf(limits)) {
      const scored = await evaluate(ctx, sandbox, setup, row, 'test', seed)
      ctx.signal.throwIfAborted()
      if (scored.error) {
        error = scored.error
        break
      }
      for (const [name, value] of Object.entries(scored.metrics)) {
        addSample(samples, `${TEST_PREFIX}${name}`, value)
      }
    }
    const metrics = meanOf(samples)
    if (!error) {
      updateRunMetrics(
        ctx.db,
        row.id,
        { ...row.metrics, ...metrics },
        { ...(row.samples ?? {}), ...samples },
      )
    } else {
      ctx.progress(`The held-out test of run ${row.seq} failed: ${error}`)
    }
    ctx.audit({
      actor: 'system',
      action: 'experiment.tested',
      model: null,
      promptHash: null,
      detail: {
        setupId: setup.id,
        runId: row.id,
        score: metrics[`${TEST_PREFIX}${setup.metric}`] ?? null,
        error,
      },
    })
    ctx.step()
    ctx.dataChanged('runs')
  }
}

/**
 * Is this run really better than the best so far? Not "did it score higher once": the difference
 * must be larger than the swing between seeds. The baseline, with nothing to beat, is always kept.
 */
function judge(
  outcome: RunOutcome,
  best: RunRow | null,
  goal: 'maximize' | 'minimize',
  metric: string,
  method: string,
): { kept: boolean; verdict: string } {
  if (outcome.status !== 'succeeded' || outcome.score === null) {
    return { kept: false, verdict: outcome.error ?? 'The run did not finish.' }
  }
  if (!best || best.score === null) {
    return {
      kept: true,
      verdict: 'The first result of this setup: there is nothing to compare it with yet.',
    }
  }
  const candidate = summarize(outcome.samples?.[metric] ?? [outcome.score])
  const incumbent = summarize(best.samples?.[metric] ?? [best.score])
  if (!candidate || !incumbent) {
    return { kept: false, verdict: `The run reported no ${metric}.` }
  }
  if (candidate.n > 1 && candidate.sd === 0 && fixesOwnSeed(method)) {
    return {
      kept: false,
      verdict:
        'method.py uses randomness but does not read LR_SEED, so every seed ran the same way and the spread could not be measured. Not kept.',
    }
  }
  const verdict = separates(candidate, incumbent, goal)
  return { kept: verdict.real, verdict: verdict.reason }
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
  const { kept, verdict } = judge(outcome, best, setup.goal, setup.metric, run.method)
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
    samples: outcome.samples ?? null,
    verdict,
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
      verdict,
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
      throw problemOf(
        `The baseline failed: ${baseline.error ?? 'no reason'} See ${baseline.logPath}.`,
        baseline.error,
      )
    }
  }
  // Improving a method that never learned anything only finds noise.
  const first = runsOf(ctx.db, setup.id).find((r) => r.seq === 0 && r.status === 'succeeded')
  const unlearned = first ? failsSanity(proposal.sanity, first.metrics) : null
  if (unlearned) {
    throw new SetupProblem(
      `The baseline ran, but it did not pass the setup's own check: ${unlearned}. Nothing was tried on top of it.`,
    )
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
      throw problemOf(
        `No successful run to start from.${baseline?.error ? ` The baseline failed: ${baseline.error}` : ''}`,
        baseline?.error ?? null,
      )
    }
    const bestMethod = await fsp.readFile(dirs.abs(best.methodPath), 'utf8')

    let pending = ctx.getCheckpoint<Checkpoint>()?.pending
    if (pending?.attempt !== attempt) {
      const agent = models[(attempt - 1) % models.length]
      if (!agent) throw new Error('No model is assigned to the experiment agent.')
      report(`Proposing change ${attempt} of ${total}`, attempt - 1)
      const spread = (row: RunRow) =>
        row.score === null
          ? null
          : describeSummary(summarize(row.samples?.[setup.metric] ?? [row.score]))
      const history: HistoryItem[] = rows.map((r) => ({
        seq: r.seq,
        rationale: r.rationale,
        score: spread(r),
        kept: r.kept,
        error: r.error,
        verdict: r.verdict,
      }))
      const prompt = proposalPrompt({
        gap,
        request,
        metric: setup.metric,
        goal: setup.goal,
        evalScript,
        dataFiles,
        bestMethod,
        bestScore: spread(best) ?? String(best.score),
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
      save(ctx, { setupId: setup.id, pending })
    }

    const took = rows.filter((r) => r.durationMs > 0).map((r) => r.durationMs)
    report(
      `Running change ${attempt} of ${total}${timeLeft(took, total - attempt + 1)}`,
      attempt - 1,
    )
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

  const { declined, gaveUp } = ctx.getCheckpoint<Checkpoint>() ?? {}
  if (declined) throw declinedError(declined)
  if (gaveUp) throw new Error(gaveUp)

  for (;;) {
    const setup = await approvedSetup(ctx, sandbox, gap, input)
    if (!setup) return { ok: false, setupId: ctx.getCheckpoint<Checkpoint>()?.setupId }
    try {
      return await exclusive(setup.id, ctx.signal, () =>
        runSetup(ctx, sandbox, setup, gap, input.request),
      )
    } catch (e) {
      ctx.signal.throwIfAborted()
      const round = ctx.getCheckpoint<Checkpoint>()?.round ?? 1
      const canRepair = e instanceof SetupProblem && setup.source === 'agent'
      if (!canRepair) throw e
      // The agent sees what went wrong at full size and writes the setup again. The researcher
      // approves the new one like the first.
      updateSetup(ctx.db, setup.id, { status: 'failed', error: e.message })
      ctx.dataChanged('setups')
      if (round >= SETUP_ROUNDS) {
        const error = `${round} setups were tried and none worked. The last reason: ${e.message}`
        save(ctx, { gaveUp: error })
        throw new Error(error)
      }
      const { conditions = [] } = setup.proposal as SetupProposal
      ctx.checkpoint({
        round: round + 1,
        failedSettings: [
          ...(ctx.getCheckpoint<Checkpoint>()?.failedSettings ?? []),
          ...conditions.flatMap((c) => c.settings),
        ],
        broken: { problem: e.message, scripts: scriptsOf(setup.proposal as SetupProposal) },
      } satisfies Checkpoint)
      ctx.audit({
        actor: 'system',
        action: 'experiment.setup.repair',
        model: null,
        promptHash: null,
        detail: { setupId: setup.id, round, problem: e.message },
      })
    }
  }
}

/** The setup this job works with, approved. Null when the researcher rejected it. */
async function approvedSetup(
  ctx: JobContext,
  sandbox: Sandbox,
  gap: Gap,
  input: { request?: string; sourceDir?: string; fresh: boolean },
): Promise<SetupRow | null> {
  const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? {}
  const round = checkpoint.round ?? 1
  let setupId = checkpoint.setupId
  if (!setupId && !input.fresh && round === 1) {
    setupId = latestReadySetup(ctx.db, gap.id)?.id
    // A retry must reuse this setup, and fail with its reason, not draft a new one.
    if (setupId) save(ctx, { setupId })
  }
  if (!setupId) {
    setupId = setupIdFor(ctx.jobId) + (round === 1 ? '' : `-${round}`)
    if (!getSetup(ctx.db, setupId)) {
      const proposed = await propose(ctx, sandbox, gap, {
        gapId: gap.id,
        sourceDir: input.sourceDir,
        request: input.request,
      })
      if ('cannot' in proposed) {
        ctx.audit({
          actor: 'agent',
          action: 'experiment.declined',
          model: proposed.ref,
          promptHash: proposed.promptHash,
          detail: { gapId: gap.id, reason: proposed.cannot },
        })
        save(ctx, { declined: proposed.cannot })
        throw declinedError(proposed.cannot)
      }
      const { proposal, ref, promptHash } = proposed
      insertDraft(ctx.db, { id: setupId, jobId: ctx.jobId, proposal, now: Date.now() })
      ctx.dataChanged('setups')
      ctx.audit({
        actor: ref ? 'agent' : 'researcher',
        action: 'experiment.setup.proposed',
        model: ref,
        promptHash,
        detail: {
          setupId,
          source: proposal.source,
          design: proposal.design ?? 'improve',
          trial: proposal.trial?.message ?? null,
        },
      })
    }
    save(ctx, { setupId })
  }

  const setup = getSetup(ctx.db, setupId)
  if (!setup) throw new Error(`The setup ${setupId} was not found.`)

  if (setup.status === 'drafted') {
    const original = setup.proposal as SetupProposal
    const key = round === 1 ? 'setup' : `setup#${round}`
    const outcome = ctx.approval<unknown>(key, 'experiment_setup', original)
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
      return null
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
  }

  const approved = getSetup(ctx.db, setupId) ?? setup
  if (approved.status === 'rejected' || approved.status === 'failed') {
    throw new Error(
      `The setup ${setupId} is ${approved.status}${approved.error ? `: ${approved.error}` : ''}.`,
    )
  }
  return approved
}

/** Prepares and locks an approved setup, then runs it to the end. */
async function runSetup(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
  gap: Gap,
  request: string | undefined,
) {
  let current = getSetup(ctx.db, setup.id) ?? setup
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
  if ((current.proposal as SetupProposal).design === 'compare') {
    await runComparison(ctx, sandbox, current)
    await runHeldOutTest(ctx, sandbox, current)
    writeVerdicts(ctx, current)
  } else {
    await runLoop(ctx, sandbox, current, gap, request)
    await runHeldOutTest(ctx, sandbox, current)
  }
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
