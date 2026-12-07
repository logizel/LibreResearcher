import { createHash } from 'node:crypto'
import { type ModelRef, type Run, type RunId, RunIdSchema } from '@libre/contracts'
import { and, asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { RunSummary, SetupProposal, SetupSummary } from '../protocol'
import { exp_Runs, exp_Setups } from './schema'

type Db = BetterSQLite3Database
export type SetupRow = typeof exp_Setups.$inferSelect
export type RunRow = typeof exp_Runs.$inferSelect

/**
 * A run id that is the same every time it is made from the same parts, so a job that runs again
 * after a crash finds its run instead of adding another (docs/team/writing-jobs.md, rule 2).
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

/** The newest setup of a gap that is locked and set up. */
/**
 * The gap's newest setup that another area's job may reuse: ready, and either not run yet or with
 * at least one run that scored. A setup whose every run failed (most often its baseline) would
 * fail again the same way, so a new one is drafted instead.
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
      .select({ score: exp_Runs.score })
      .from(exp_Runs)
      .where(eq(exp_Runs.setupId, setup.id))
      .all()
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
    kept: row.kept,
    logPath: row.logPath,
    pythonVersion: row.pythonVersion,
    packages: row.packages,
    startedAt: row.startedAt,
    durationMs: row.durationMs,
  }
}

export function toRunSummary(row: RunRow): RunSummary {
  return {
    ...toRun(row),
    seq: row.seq,
    status: row.status,
    error: row.error,
    rationale: row.rationale,
    proposedBy: (row.proposedBy as ModelRef | null) ?? null,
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
    }
  })
}
