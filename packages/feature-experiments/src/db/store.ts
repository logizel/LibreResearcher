import { createHash } from 'node:crypto'
import { type ModelRef, type Run, type RunId, RunIdSchema } from '@libre/contracts'
import { describeSummary, summarize } from '@libre/core'
import { and, asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { type RunSummary, type SetupProposal, type SetupSummary, TEST_PREFIX } from '../protocol'
import { exp_Runs, exp_Setups } from './schema'

type Db = BetterSQLite3Database
export type SetupRow = typeof exp_Setups.$inferSelect
export type RunRow = typeof exp_Runs.$inferSelect

/**
 * A run id that is the same every time it is made from the same parts, so a job that runs again
 * after a crash finds its run instead of adding another.
 */
export function stableRunId(...parts: string[]): RunId {
  const hex = createHash('sha256').update(parts.join('\n')).digest('hex')
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  return RunIdSchema.parse(`run_${uuid}`)
}

export const setupIdFor = (jobId: string) => `setup_${jobId.replace(/^job_/, '')}`

export function getSetup(db: Db, id: string): SetupRow | null {
  return db.select().from(exp_Setups).where(eq(exp_Setups.id, id)).get() ?? null
}

/**
 * The gap's newest setup that another area's job may reuse: ready, and either not run yet or with
 * at least one run that scored. A setup whose every run failed (most often its baseline) would
 * fail again the same way, so a new one is drafted instead. So is one after a comparison that has
 * its results: running it again would only find the same runs.
 */
export function latestReadySetup(db: Db, gapId: string): SetupRow | null {
  const ready = db
    .select()
    .from(exp_Setups)
    .where(and(eq(exp_Setups.gapId, gapId), eq(exp_Setups.status, 'ready')))
    .orderBy(desc(exp_Setups.createdAt))
    .all()
  for (const setup of ready) {
    const runs = db
      .select({ score: exp_Runs.score, purpose: exp_Runs.purpose })
      .from(exp_Runs)
      .where(eq(exp_Runs.setupId, setup.id))
      .all()
    if (runs.some((r) => r.purpose === 'result')) continue
    if (runs.length === 0 || runs.some((r) => r.score !== null)) return setup
  }
  return null
}

export function insertDraft(
  db: Db,
  row: { id: string; jobId: string; proposal: SetupProposal; now: number },
): void {
  db.insert(exp_Setups)
    .values({
      id: row.id,
      gapId: row.proposal.gap.id,
      gapDescription: row.proposal.gap.description,
      jobId: row.jobId,
      source: row.proposal.source,
      status: 'drafted',
      proposal: row.proposal,
      metric: row.proposal.metric,
      goal: row.proposal.goal,
      createdAt: row.now,
      updatedAt: row.now,
    })
    .onConflictDoNothing()
    .run()
}

export function updateSetup(db: Db, id: string, values: Partial<typeof exp_Setups.$inferInsert>) {
  db.update(exp_Setups)
    .set({ ...values, updatedAt: Date.now() })
    .where(eq(exp_Setups.id, id))
    .run()
}

export function runsOf(db: Db, setupId: string): RunRow[] {
  return db
    .select()
    .from(exp_Runs)
    .where(eq(exp_Runs.setupId, setupId))
    .orderBy(asc(exp_Runs.seq))
    .all()
}

export function getRunRow(db: Db, id: string): RunRow | null {
  return db.select().from(exp_Runs).where(eq(exp_Runs.id, id)).get() ?? null
}

export function insertRun(db: Db, row: typeof exp_Runs.$inferInsert): void {
  db.insert(exp_Runs).values(row).onConflictDoNothing().run()
}

export function updateRunMetrics(
  db: Db,
  id: string,
  metrics: Record<string, number>,
  samples?: Record<string, number[]>,
): void {
  db.update(exp_Runs)
    .set(samples ? { metrics, samples } : { metrics })
    .where(eq(exp_Runs.id, id))
    .run()
}

export function updateRunVerdict(db: Db, id: string, verdict: string): void {
  db.update(exp_Runs).set({ verdict }).where(eq(exp_Runs.id, id)).run()
}

/** The kept run with the best score: the method the next change starts from. */
export function bestRun(rows: RunRow[], goal: 'maximize' | 'minimize'): RunRow | null {
  let best: RunRow | null = null
  for (const row of rows) {
    if (!row.kept || row.score === null) continue
    if (!best || best.score === null) best = row
    else if (goal === 'maximize' ? row.score > best.score : row.score < best.score) best = row
  }
  return best
}

export function toRun(row: RunRow): Run {
  return {
    id: RunIdSchema.parse(row.id),
    setupId: row.setupId,
    methodDiff: row.methodDiff,
    metrics: row.metrics,
    ...(row.samples ? { samples: row.samples } : {}),
    kept: row.kept,
    ...(row.verdict ? { verdict: row.verdict } : {}),
    ...(row.condition ? { condition: row.condition } : {}),
    ...(row.purpose ? { purpose: row.purpose } : {}),
    logPath: row.logPath,
    pythonVersion: row.pythonVersion,
    packages: row.packages,
    startedAt: row.startedAt,
    durationMs: row.durationMs,
  }
}

/** A metric of a run with its spread over the seeds, or null when the run has no such metric. */
export function spreadOf(row: RunRow, metric: string): string | null {
  const value = row.metrics[metric]
  if (value === undefined) return null
  return describeSummary(summarize(row.samples?.[metric] ?? [value]))
}

export function toRunSummary(row: RunRow, metric?: string): RunSummary {
  return {
    ...toRun(row),
    seq: row.seq,
    status: row.status,
    error: row.error,
    rationale: row.rationale,
    proposedBy: (row.proposedBy as ModelRef | null) ?? null,
    ...(row.verdict ? { verdict: row.verdict } : {}),
    scoreText: metric ? spreadOf(row, metric) : null,
    testText: metric ? spreadOf(row, `${TEST_PREFIX}${metric}`) : null,
  }
}

export function listAllRuns(db: Db): RunRow[] {
  return db.select().from(exp_Runs).orderBy(asc(exp_Runs.startedAt), asc(exp_Runs.seq)).all()
}

export function listSetupSummaries(db: Db): SetupSummary[] {
  const setups = db.select().from(exp_Setups).orderBy(desc(exp_Setups.createdAt)).all()
  return setups.map((setup) => {
    const runs = runsOf(db, setup.id)
    const best = bestRun(runs, setup.goal)
    const proposal = setup.proposal as SetupProposal
    return {
      id: setup.id,
      gapId: setup.gapId,
      gapDescription: setup.gapDescription,
      source: setup.source,
      status: setup.status,
      metric: setup.metric,
      goal: setup.goal,
      ...(proposal.design ? { design: proposal.design } : {}),
      ...(proposal.question ? { question: proposal.question } : {}),
      limits: proposal.limits,
      network: proposal.network,
      datasetHash: setup.datasetHash,
      evalScriptHash: setup.evalScriptHash,
      pythonVersion: setup.pythonVersion,
      packages: setup.packages ?? {},
      error: setup.error,
      createdAt: setup.createdAt,
      runs: runs.length,
      best: best && best.score !== null ? { runId: best.id, value: best.score } : null,
      bestText: best ? spreadOf(best, setup.metric) : null,
      test: best?.metrics[`${TEST_PREFIX}${setup.metric}`] ?? null,
      testText: best ? spreadOf(best, `${TEST_PREFIX}${setup.metric}`) : null,
    }
  })
}
