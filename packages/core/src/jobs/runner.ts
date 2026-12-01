import {
  type Approval,
  type ApprovalId,
  type ApprovalKind,
  type ApprovalOutcome,
  ApprovalResponseSchema,
  type FeatureModule,
  type Job,
  type JobContext,
  type JobHandler,
  type JobId,
  JobIdSchema,
  type JobStatus,
  type ModelRegistry,
  type ModuleId,
  newId,
  type Ports,
} from '@libre/contracts'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { writeAudit } from '../audit'
import type { ProjectHandle } from '../db/open'
import { coreApprovals, coreJobs } from '../db/schema'
import {
  type ApprovalAnswer,
  findOrCreateApproval,
  getApproval,
  outcomeOf,
  PauseForApproval,
  toApproval,
} from './approvals'
import { defaultSleep, JobCancelledError, StepLimitError, TimeLimitError, withRetry } from './retry'

export const DEFAULT_LIMITS = { maxSteps: 200, maxMs: 30 * 60_000, maxAttempts: 3 } as const

/** Base wait before the first retry; doubles on each further retry. */
const RETRY_BASE_MS = 500
/** setTimeout cannot wait longer than this; longer limits mean "no time limit". */
const MAX_TIMER_MS = 2 ** 31 - 1
const FINISHED: JobStatus[] = ['succeeded', 'failed', 'cancelled']

export type RunnerEvent =
  | { type: 'job'; job: Job }
  | { type: 'progress'; jobId: JobId; message: string; data?: unknown }
  | { type: 'approval'; approval: Approval }

export interface JobRunnerOptions {
  project: ProjectHandle
  modules: FeatureModule[]
  ports: Ports
  models: ModelRegistry
  emit: (e: RunnerEvent) => void
  /** Waits between retries. Defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>
  /** Clock for stored timestamps, in epoch ms. Defaults to `Date.now`. */
  now?: () => number
}

export interface JobRunner {
  /** Validates `input` with the handler's schema and stores a `queued` job. */
  enqueue(module: ModuleId, type: string, input: unknown): JobId
  /** Runs queued jobs, one at a time, until none is queued. Calls are serialized. */
  tick(): Promise<void>
  /**
   * Records the researcher's answer and re-queues the job if it was waiting. Throws if the
   * approval's job was cancelled or the approval is already resolved.
   */
  respond(approvalId: ApprovalId, r: ApprovalAnswer): void
  /** Cancels a job that has not finished. A cancelled job never runs again. */
  cancel(jobId: JobId): void
  /** Crash recovery: jobs left `running` by a previous session go back to `queued`. */
  recover(): void
  list(): Job[]
  listApprovals(status?: Approval['status']): Approval[]
}

type JobRow = typeof coreJobs.$inferSelect
type Limits = { maxSteps: number; maxMs: number; maxAttempts: number }

const toJob = (row: JobRow): Job => ({ ...row, id: row.id as JobId })
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Single-threaded job runner. Approvals use a replay model: a handler that asks for an approval
 * that is not answered yet is unwound with `PauseForApproval` and the job waits; once answered the
 * job is re-queued and the handler runs again from the start, skipping finished work via its
 * checkpoint, and the same approval key now returns the stored outcome.
 *
 * Limits apply per run of the handler: `maxSteps` counts `ctx.step()` calls and `maxMs` is wall
 * time, both reset on every attempt and every replay. `attempts` counts every handler invocation.
 */
export function createJobRunner(opts: JobRunnerOptions): JobRunner {
  const { project, ports, models, emit } = opts
  const db = project.db
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? defaultSleep

  const handlerKey = (module: ModuleId, type: string) => `${module}:${type}`
  const handlers = new Map<string, JobHandler<unknown>>()
  for (const m of opts.modules) {
    for (const h of m.jobs) {
      const key = handlerKey(m.id, h.type)
      if (handlers.has(key)) throw new Error(`Duplicate job handler "${h.type}" in "${m.id}"`)
      handlers.set(key, h)
    }
  }

  /** The job `tick` is working on, including while it waits between retries. */
  let currentJob: JobId | null = null
  /** Aborts the handler run in progress (cancel or time limit). */
  let activeRun: { jobId: JobId; controller: AbortController } | null = null
  let tickChain: Promise<void> = Promise.resolve()

  function readJob(id: JobId): Job | undefined {
    const row = db.select().from(coreJobs).where(eq(coreJobs.id, id)).get()
    return row && toJob(row)
  }

  function emitJob(id: JobId): void {
    const job = readJob(id)
    if (job) emit({ type: 'job', job })
  }

  /** Moves the job to `to` only if it is currently in one of `from`. Emits on change. */
  function transition(
    id: JobId,
    from: JobStatus[],
    to: JobStatus,
    extra: Partial<Pick<JobRow, 'error'>> = {},
  ): boolean {
    const result = db
      .update(coreJobs)
      .set({ ...extra, status: to, updatedAt: now() })
      .where(and(eq(coreJobs.id, id), inArray(coreJobs.status, from)))
      .run()
    if (result.changes === 0) return false
    emitJob(id)
    return true
  }

  function patchJob(id: JobId, patch: Partial<Pick<JobRow, 'checkpoint' | 'steps'>>): void {
    db.update(coreJobs)
      .set({ ...patch, updatedAt: now() })
      .where(eq(coreJobs.id, id))
      .run()
  }

  /** One invocation of the handler, raced against its time limit and cancellation. */
  async function runAttempt(
    job: Job,
    handler: JobHandler<unknown>,
    input: unknown,
    limits: Limits,
  ): Promise<unknown> {
    const jobId = job.id
    // Cancelled (or recovered) while waiting for this retry.
    if (readJob(jobId)?.status !== 'running') throw new JobCancelledError(jobId)
    db.update(coreJobs)
      .set({ attempts: sql`${coreJobs.attempts} + 1`, steps: 0, updatedAt: now() })
      .where(eq(coreJobs.id, jobId))
      .run()

    const controller = new AbortController()
    const { signal } = controller
    activeRun = { jobId, controller }
    let steps = 0
    let closed = false
    // The first pause or step-limit signal wins even if the handler catches it.
    let fatal: Error | null = null

    const assertOpen = () => {
      if (closed) throw new Error(`Job ${jobId}: context used after its run ended`)
    }
    const assertRunning = () => {
      assertOpen()
      if (signal.aborted) throw signal.reason
    }

    const ctx: JobContext = {
      jobId,
      db,
      ports,
      models,
      signal,
      progress(message, data) {
        assertOpen()
        emit({ type: 'progress', jobId, message, data })
      },
      step() {
        assertRunning()
        steps++
        patchJob(jobId, { steps })
        if (steps > limits.maxSteps) {
          fatal ??= new StepLimitError(limits.maxSteps)
          throw fatal
        }
      },
      getCheckpoint<T>() {
        return (readJob(jobId)?.checkpoint ?? null) as T | null
      },
      checkpoint(value) {
        assertOpen()
        patchJob(jobId, { checkpoint: value ?? null })
      },
      approval<T>(key: string, kind: ApprovalKind, payload: unknown): ApprovalOutcome<T> {
        assertRunning()
        const { approval, created } = findOrCreateApproval(db, {
          jobId,
          key,
          kind,
          payload,
          now: now(),
        })
        if (created) emit({ type: 'approval', approval })
        if (approval.status === 'pending') {
          fatal ??= new PauseForApproval(approval.id)
          throw fatal
        }
        return outcomeOf<T>(approval)
      },
      audit(e) {
        assertOpen()
        writeAudit(db, { ...e, id: crypto.randomUUID(), ts: now(), module: job.module, jobId })
      },
    }

    const timer =
      limits.maxMs <= MAX_TIMER_MS
        ? setTimeout(() => controller.abort(new TimeLimitError(limits.maxMs)), limits.maxMs)
        : undefined
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    // A handler that ignores its signal keeps running after the race is lost; swallow its outcome.
    const run = (async () => handler.run(ctx, input))()
    run.catch(() => {})

    try {
      const result = await Promise.race([run, aborted])
      if (fatal) throw fatal
      return result
    } catch (e) {
      throw fatal ?? e
    } finally {
      closed = true
      clearTimeout(timer)
      activeRun = null
    }
  }

  async function runJob(job: Job): Promise<void> {
    const handler = handlers.get(handlerKey(job.module, job.type))
    if (!handler) {
      transition(job.id, ['queued'], 'failed', {
        error: `Unknown job type "${job.type}" for module "${job.module}"`,
      })
      return
    }
    if (!transition(job.id, ['queued'], 'running')) return

    const parsed = handler.input.safeParse(job.input)
    if (!parsed.success) {
      transition(job.id, ['running'], 'failed', { error: parsed.error.message })
      return
    }
    const limits: Limits = {
      maxSteps: handler.limits?.maxSteps ?? DEFAULT_LIMITS.maxSteps,
      maxMs: handler.limits?.maxMs ?? DEFAULT_LIMITS.maxMs,
      maxAttempts: handler.limits?.maxAttempts ?? DEFAULT_LIMITS.maxAttempts,
    }

    currentJob = job.id
    try {
      await withRetry(() => runAttempt(job, handler, parsed.data, limits), {
        maxAttempts: limits.maxAttempts,
        baseMs: RETRY_BASE_MS,
        sleep,
      })
      transition(job.id, ['running'], 'succeeded', { error: null })
    } catch (e) {
      if (e instanceof PauseForApproval) {
        // The researcher may have answered while the handler was still unwinding; then the job
        // must run again now instead of waiting for an answer that already came.
        const answered = getApproval(db, e.approvalId)?.status !== 'pending'
        transition(job.id, ['running'], answered ? 'queued' : 'waiting_approval')
      } else {
        // No-op when the job was cancelled meanwhile: it stays cancelled.
        transition(job.id, ['running'], 'failed', { error: messageOf(e) })
      }
    } finally {
      currentJob = null
    }
  }

  async function drain(): Promise<void> {
    for (;;) {
      const next = db
        .select()
        .from(coreJobs)
        .where(eq(coreJobs.status, 'queued'))
        .orderBy(asc(coreJobs.createdAt), asc(sql`rowid`))
        .limit(1)
        .get()
      if (!next) return
      await runJob(toJob(next))
    }
  }

  return {
    enqueue(module, type, input) {
      const handler = handlers.get(handlerKey(module, type))
      if (!handler) throw new Error(`Unknown job type "${type}" for module "${module}"`)
      handler.input.parse(input)

      const id = JobIdSchema.parse(newId('job'))
      const t = now()
      db.insert(coreJobs)
        .values({
          id,
          module,
          type,
          status: 'queued',
          input: input ?? null,
          checkpoint: null,
          attempts: 0,
          steps: 0,
          error: null,
          createdAt: t,
          updatedAt: t,
        })
        .run()
      emitJob(id)
      return id
    },

    tick() {
      const run = tickChain.then(drain)
      tickChain = run.catch(() => {})
      return run
    },

    respond(approvalId, r) {
      const { id: _id, ...answer } = ApprovalResponseSchema.parse({ ...r, id: approvalId })
      const requeued = db.transaction((tx) => {
        const row = tx.select().from(coreApprovals).where(eq(coreApprovals.id, approvalId)).get()
        if (!row) throw new Error(`Approval ${approvalId} not found`)
        const job = tx.select().from(coreJobs).where(eq(coreJobs.id, row.jobId)).get()
        if (!job || job.status === 'cancelled') {
          throw new Error(`Approval ${approvalId} cannot be answered: its job was cancelled`)
        }
        if (row.status !== 'pending') {
          throw new Error(`Approval ${approvalId} is already resolved (${row.status})`)
        }
        tx.update(coreApprovals)
          .set({ status: answer.decision, response: answer, respondedAt: now() })
          .where(eq(coreApprovals.id, approvalId))
          .run()
        const moved = tx
          .update(coreJobs)
          .set({ status: 'queued', updatedAt: now() })
          .where(and(eq(coreJobs.id, row.jobId), eq(coreJobs.status, 'waiting_approval')))
          .run()
        return moved.changes > 0 ? (row.jobId as JobId) : null
      })
      if (requeued) emitJob(requeued)
    },

    cancel(jobId) {
      const job = readJob(jobId)
      if (!job) throw new Error(`Job ${jobId} not found`)
      if (FINISHED.includes(job.status)) return

      const reason: ApprovalAnswer = { decision: 'rejected', reason: 'Job cancelled' }
      db.transaction((tx) => {
        tx.update(coreJobs)
          .set({ status: 'cancelled', updatedAt: now() })
          .where(eq(coreJobs.id, jobId))
          .run()
        // Pending approvals of a cancelled job are no longer actionable.
        tx.update(coreApprovals)
          .set({ status: 'rejected', response: reason, respondedAt: now() })
          .where(and(eq(coreApprovals.jobId, jobId), eq(coreApprovals.status, 'pending')))
          .run()
      })
      emitJob(jobId)
      if (activeRun?.jobId === jobId) activeRun.controller.abort(new JobCancelledError(jobId))
    },

    recover() {
      const orphans = db
        .select({ id: coreJobs.id })
        .from(coreJobs)
        .where(eq(coreJobs.status, 'running'))
        .all()
      for (const { id } of orphans) {
        if (id !== currentJob) transition(id as JobId, ['running'], 'queued')
      }
    },

    list() {
      return db
        .select()
        .from(coreJobs)
        .orderBy(asc(coreJobs.createdAt), asc(sql`rowid`))
        .all()
        .map(toJob)
    },

    listApprovals(status) {
      return db
        .select()
        .from(coreApprovals)
        .where(status === undefined ? undefined : eq(coreApprovals.status, status))
        .orderBy(asc(coreApprovals.createdAt), asc(sql`rowid`))
        .all()
        .map(toApproval)
    },
  }
}
