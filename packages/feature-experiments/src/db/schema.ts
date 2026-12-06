import { integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/**
 * One experiment setup: the locked dataset, evaluation script and metric for a gap, and the method
 * it starts from. Files live in the project folder under `experiments/<id>/`.
 */
export const exp_Setups = sqliteTable('exp_setups', {
  id: text('id').primaryKey(),
  gapId: text('gap_id').notNull(),
  gapDescription: text('gap_description').notNull(),
  /** The job that made it. */
  jobId: text('job_id').notNull(),
  source: text('source', { enum: ['folder', 'agent'] }).notNull(),
  status: text('status', {
    enum: ['drafted', 'approved', 'ready', 'rejected', 'failed'],
  }).notNull(),
  /** The `SetupProposal` the researcher approved (or was asked to approve), as JSON. */
  proposal: text('proposal', { mode: 'json' }).notNull(),
  metric: text('metric').notNull(),
  goal: text('goal', { enum: ['maximize', 'minimize'] }).notNull(),
  datasetHash: text('dataset_hash'),
  evalScriptHash: text('eval_script_hash'),
  /** Hash of prepare.py and the requirements, checked with the other two before every run. */
  lockHash: text('lock_hash'),
  envHash: text('env_hash'),
  pythonVersion: text('python_version'),
  packages: text('packages', { mode: 'json' }).$type<Record<string, string>>(),
  error: text('error'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** One run of a method in the sandbox. Shaped after the contract's `Run`. */
export const exp_Runs = sqliteTable(
  'exp_runs',
  {
    id: text('id').primaryKey(),
    setupId: text('setup_id')
      .notNull()
      .references(() => exp_Setups.id),
    jobId: text('job_id').notNull(),
    /** 0 is the baseline, then 1, 2, … across every job of the setup. */
    seq: integer('seq').notNull(),
    status: text('status', { enum: ['succeeded', 'failed', 'timed_out'] }).notNull(),
    error: text('error'),
    rationale: text('rationale').notNull(),
    proposedBy: text('proposed_by', { mode: 'json' }).$type<{
      providerId: string
      modelId: string
    } | null>(),
    methodDiff: text('method_diff').notNull(),
    /** Project-relative path of the method this run used. */
    methodPath: text('method_path').notNull(),
    metrics: text('metrics', { mode: 'json' }).$type<Record<string, number>>().notNull(),
    /** The setup's metric, copied out so the best run can be found in SQL. */
    score: real('score'),
    kept: integer('kept', { mode: 'boolean' }).notNull(),
    logPath: text('log_path').notNull(),
    pythonVersion: text('python_version').notNull(),
    packages: text('packages', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    startedAt: integer('started_at').notNull(),
    durationMs: integer('duration_ms').notNull(),
  },
  (table) => [uniqueIndex('exp_runs_setup_seq').on(table.setupId, table.seq)],
)
