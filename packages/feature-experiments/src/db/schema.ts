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
    /** Every measurement behind `metrics`: one list per metric, one entry per seed. */
    samples: text('samples', { mode: 'json' }).$type<Record<string, number[]>>(),
    /** Why the change was kept or not, in plain English, from the test over the seeds. */
    verdict: text('verdict'),
    /** In a comparison: the condition and its settings, such as `Adam (lr=0.03)`. */
    condition: text('condition'),
    /** In a comparison: whether the run chose settings or is a result. */
    purpose: text('purpose', { enum: ['tuning', 'result'] }),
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

/**
 * A theorem to prove in Lean, and what the kernel said. One row per prove job. The statement is
 * what the researcher approved; `statement_hash` ties every attempt to exactly that text.
 */
export const exp_Proofs = sqliteTable('exp_proofs', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull(),
  statement: text('statement').notNull(),
  theorem: text('theorem').notNull(),
  statementHash: text('statement_hash').notNull(),
  /** The sentence of the paper this theorem stands for, if the researcher gave one. */
  claim: text('claim'),
  status: text('status', { enum: ['checking', 'verified', 'unproven', 'invalid'] }).notNull(),
  /** The proof the kernel accepted. */
  proof: text('proof'),
  axioms: text('axioms', { mode: 'json' }).$type<string[]>().notNull(),
  reason: text('reason'),
  leanVersion: text('lean_version').notNull(),
  mathlibVersion: text('mathlib_version').notNull(),
  attempts: integer('attempts').notNull(),
  createdAt: integer('created_at').notNull(),
  checkedAt: integer('checked_at').notNull(),
})

/** Every proof attempt, also the rejected ones, with Lean's own errors. */
export const exp_ProofAttempts = sqliteTable(
  'exp_proof_attempts',
  {
    id: text('id').primaryKey(),
    proofId: text('proof_id')
      .notNull()
      .references(() => exp_Proofs.id),
    seq: integer('seq').notNull(),
    proof: text('proof').notNull(),
    verified: integer('verified', { mode: 'boolean' }).notNull(),
    /** Why it was refused, in plain English. */
    reason: text('reason'),
    /** Lean's error messages, clipped. */
    errors: text('errors'),
    axioms: text('axioms', { mode: 'json' }).$type<string[]>().notNull(),
    proposedBy: text('proposed_by', { mode: 'json' }).$type<{
      providerId: string
      modelId: string
    } | null>(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [uniqueIndex('exp_proof_attempts_seq').on(table.proofId, table.seq)],
)
