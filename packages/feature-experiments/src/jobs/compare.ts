import fsp from 'node:fs/promises'
import type { JobContext, ProgressData } from '@libre/contracts'
import { compareMeans, summarize } from '@libre/core'
import {
  getRunRow,
  insertRun,
  type RunRow,
  runsOf,
  type SetupRow,
  stableRunId,
  updateRunVerdict,
} from '../db/store'
import {
  type Condition,
  conditionLabel,
  type Setting,
  type SetupProposal,
  TEST_PREFIX,
} from '../protocol'
import type { Sandbox } from '../sandbox'
import {
  executeRun,
  failsSanity,
  layout,
  problemOf,
  SetupProblem,
  timeLeft,
  verifyLocked,
} from './run'

/**
 * The seeds that settings are chosen on. They are never the seeds of a result: a setting that was
 * lucky on these gets no help from that luck when it is measured.
 */
const TUNING_SEEDS = [1001, 1002]

/** `delay=4000, val_accuracy=0.1`: shows whether a run learned nothing or only memorized. */
const metricsText = (metrics: Record<string, number>) =>
  Object.entries(metrics)
    .filter(([name]) => !name.startsWith(TEST_PREFIX))
    .slice(0, 12)
    .map(([name, value]) => `${name}=${Number(value.toPrecision(3))}`)
    .join(', ')

/**
 * A controlled comparison. Every condition gets the same number of settings to try, on the same
 * tuning seeds. Its best setting is then measured on fresh seeds, the same ones for each condition.
 * No model is asked anything here, and nothing is dropped for being an unwelcome answer.
 */
export async function runComparison(
  ctx: JobContext,
  sandbox: Sandbox,
  setup: SetupRow,
): Promise<void> {
  const proposal = setup.proposal as SetupProposal
  const conditions = proposal.conditions ?? []
  const perCondition = conditions[0]?.settings.length ?? 1
  const tuned = perCondition > 1
  const tuningRuns = tuned ? conditions.length * perCondition : 0
  const total = tuningRuns + conditions.length
  const dirs = layout(ctx.projectDir, setup.id)
  const method = await fsp.readFile(dirs.abs(dirs.baseline), 'utf8')
  const better = (a: number, b: number) => (setup.goal === 'maximize' ? a > b : a < b)

  await verifyLocked(ctx, setup, true)

  const measure = async (run: {
    seq: number
    condition: Condition
    setting: Setting
    purpose: 'tuning' | 'result'
  }): Promise<RunRow> => {
    const id = stableRunId(setup.id, run.purpose, String(run.seq))
    const existing = getRunRow(ctx.db, id)
    if (existing) return existing
    await verifyLocked(ctx, setup, false)
    const label = conditionLabel(run.condition, run.setting)
    const took = runsOf(ctx.db, setup.id).map((r) => r.durationMs)
    const what = run.purpose === 'tuning' ? 'Trying a setting' : 'Measuring'
    ctx.progress(`${what}: ${label}${timeLeft(took, total - run.seq)}`, {
      experiment: what,
      done: run.seq,
      total,
    } satisfies ProgressData)
    const startedAt = Date.now()
    const outcome = await executeRun(ctx, sandbox, setup, {
      id,
      seq: run.seq,
      method,
      ...(run.purpose === 'tuning' ? { seeds: TUNING_SEEDS } : {}),
      env: { LR_CONDITION: run.condition.name, LR_SETTING: JSON.stringify(run.setting) },
    })
    ctx.signal.throwIfAborted()
    const problem = outcome.error ?? failsSanity(proposal.sanity, outcome.metrics)
    insertRun(ctx.db, {
      id,
      setupId: setup.id,
      jobId: ctx.jobId,
      seq: run.seq,
      status: outcome.status,
      error: outcome.error,
      rationale:
        run.purpose === 'tuning'
          ? `Choosing the settings of “${run.condition.name}”: ${label}`
          : `Result of “${run.condition.name}”: ${label}`,
      proposedBy: null,
      methodDiff: '',
      methodPath: outcome.methodPath,
      metrics: outcome.metrics,
      samples: outcome.samples ?? null,
      verdict: problem ? `It did not pass the setup's own check: ${problem}.` : null,
      condition: label,
      purpose: run.purpose,
      score: outcome.score,
      // One that did not pass the check is a result too, but never the best one.
      kept: run.purpose === 'result' && outcome.status === 'succeeded' && !problem,
      logPath: outcome.logPath,
      pythonVersion: setup.pythonVersion ?? '',
      packages: setup.packages ?? {},
      startedAt,
      durationMs: Date.now() - startedAt,
    })
    ctx.dataChanged('runs')
    ctx.audit({
      actor: 'system',
      action: 'experiment.run',
      model: null,
      promptHash: null,
      detail: {
        runId: id,
        setupId: setup.id,
        seq: run.seq,
        condition: label,
        purpose: run.purpose,
        status: outcome.status,
        score: outcome.score,
      },
    })
    ctx.step()
    const row = getRunRow(ctx.db, id)
    if (!row) throw new Error('The run was not stored.')
    return row
  }

  // 1. The settings of each condition, all on the same tuning seeds.
  const chosen: Setting[] = []
  let passed = 0
  const refused: string[] = []
  for (const [c, condition] of conditions.entries()) {
    if (!tuned) {
      chosen.push(condition.settings[0] ?? {})
      passed++
      continue
    }
    let best: { setting: Setting; score: number } | null = null
    // Of a condition that never passes the check, the setting that came closest to it.
    let closest: { setting: Setting; value: number } | null = null
    const rows: RunRow[] = []
    for (const [s, setting] of condition.settings.entries()) {
      const row = await measure({
        seq: c * perCondition + s,
        condition,
        setting,
        purpose: 'tuning',
      })
      rows.push(row)
      if (row.status !== 'succeeded' || row.score === null) continue
      const { sanity } = proposal
      if (sanity && failsSanity(sanity, row.metrics)) {
        const value = row.metrics[sanity.metric] ?? Number.NaN
        const nearer = sanity.op === '>=' ? (v: number) => value > v : (v: number) => value < v
        if (!closest || nearer(closest.value)) closest = { setting, value }
        continue
      }
      if (!best || better(row.score, best.score)) best = { setting, score: row.score }
    }
    if (rows.every((r) => r.status !== 'succeeded')) {
      const error = rows[0]?.error ?? 'no reason'
      throw problemOf(
        `Every setting of the condition “${condition.name}” failed. ${error} See ${rows[0]?.logPath}.`,
        error,
      )
    }
    chosen.push(best?.setting ?? closest?.setting ?? condition.settings[0] ?? {})
    if (best) passed++
    else {
      const why = rows.map((r) => failsSanity(proposal.sanity, r.metrics)).filter(Boolean)
      refused.push(`“${condition.name}”: ${why.join('; ')}`)
    }
  }
  if (passed === 0) {
    throw new SetupProblem(
      `No condition passed the setup's own check, whatever its settings. ${refused.join('. ')}. Everything these runs measured: ${runsOf(
        ctx.db,
        setup.id,
      )
        .map((r) => `${r.condition}: ${metricsText(r.metrics)}`)
        .join('; ')}.`,
    )
  }

  // 2. The result of each condition, on fresh seeds. One condition passed the check, so the setup
  // works. That another one does not pass is then a finding, and it is measured like the rest.
  const results: RunRow[] = []
  for (const [c, condition] of conditions.entries()) {
    const setting = chosen[c] ?? {}
    results.push(await measure({ seq: tuningRuns + c, condition, setting, purpose: 'result' }))
  }
  const failed = results.filter((r) => r.status !== 'succeeded')
  if (results.length > 0 && failed.length === results.length) {
    throw problemOf(`Every condition failed. ${failed[0]?.error}`, failed[0]?.error ?? null)
  }
  if (!tuned && results.every((r) => failsSanity(proposal.sanity, r.metrics))) {
    throw new SetupProblem(
      `No condition passed the setup's own check. ${results.map((r) => `“${r.condition}”: ${failsSanity(proposal.sanity, r.metrics)}`).join('. ')}.`,
    )
  }
}

/** On how many seeds a run passed the check, when it was measured on each. */
function seedsPassed(sanity: SetupProposal['sanity'], row: RunRow): string {
  const values = sanity ? (row.samples?.[sanity.metric] ?? []) : []
  if (!sanity || values.length === 0) return 'not'
  const ok = values.filter((v) => !failsSanity(sanity, { [sanity.metric]: v })).length
  return `on ${ok} of ${values.length} seeds`
}

/**
 * Compares every pair of results and stores what the test says with each of them. It uses the
 * held-out scores when there are any, since the settings were chosen on the validation data. A
 * condition that did not pass the check has no meaningful score: a delay of a run that never got
 * there is not a delay. It is compared with the others by the check's own metric.
 */
export function writeVerdicts(ctx: JobContext, setup: SetupRow): void {
  const proposal = setup.proposal as SetupProposal
  const { sanity } = proposal
  const rows = runsOf(ctx.db, setup.id)
  const results = rows.filter((r) => r.purpose === 'result' && r.status === 'succeeded')
  const heldOut = (metric: string) =>
    results.every((r) => r.samples?.[`${TEST_PREFIX}${metric}`]?.length)
      ? `${TEST_PREFIX}${metric}`
      : metric
  const pairs = (results.length * (results.length - 1)) / 2
  // Without this, a reader takes them for differences between the validation scores beside them.
  const scale = `Each difference is this condition minus the other, on the ${
    heldOut(setup.metric) === setup.metric ? 'validation' : 'held-out test'
  } data.`
  for (const row of results) {
    const check = failsSanity(sanity, row.metrics)
    const parts = results
      .filter((other) => other.id !== row.id)
      .map((other) => {
        const byCheck = sanity && (check || failsSanity(sanity, other.metrics))
        const metric = heldOut(byCheck ? sanity.metric : setup.metric)
        const mine = row.samples?.[metric] ?? []
        const theirs = other.samples?.[metric] ?? []
        const a = summarize(mine)
        const b = summarize(theirs)
        if (!a || !b) return ''
        const same =
          a.sd > 0 && JSON.stringify(mine) === JSON.stringify(theirs)
            ? ' Every seed gave exactly the same score in both, so method.py may ignore the condition: check it.'
            : ''
        const by = byCheck ? `, by ${sanity.metric}` : ''
        return `Against “${other.condition}”${by}: ${compareMeans(a, b, { comparisons: pairs }).reason}${same}`
      })
    const verdict = [
      check
        ? `It passed the setup's own check ${seedsPassed(sanity, row)} (${check}), so its ${setup.metric} is not a result.`
        : '',
      scale,
      ...parts,
    ]
      .filter(Boolean)
      .join(' ')
    updateRunVerdict(ctx.db, row.id, verdict)
  }
  ctx.dataChanged('runs')
}
