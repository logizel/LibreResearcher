import {
  type Approval,
  type ApprovalId,
  type ApprovalKind,
  type ApprovalOutcome,
  ApprovalResponseSchema,
  type EnqueueRequest,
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
  type ProgressData,
  sharedJobs,
} from '@libre/contracts'
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import { writeAudit } from '../audit'
import type { ProjectHandle } from '../db/open'
import { coreApprovals, coreJobs } from '../db/schema'
import { type AppHost, createBaseContext } from '../host'
import { describeModelError } from '../models/errors'
import { watchModels } from '../models/watch'
import type { DataEvent } from '../queries'
import { MAX_TIMER_MS } from '../timers'
import {
  type ApprovalAnswer,
  CANCELLED_RESPONSE,
  closeApprovals,
  FAILED_RESPONSE,
  findOrCreateApproval,
  getApproval,
  outcomeOf,
  PauseForApproval,
  toApproval,
} from './approvals'
import {
  ChildLimitError,
  defaultSleep,
  JobCancelledError,
  JobStoppedError,
  StepLimitError,
  TimeLimitError,
  withRetry,
} from './retry'

export const DEFAULT_LIMITS = { maxSteps: 200, maxMs: 30 * 60_000, maxAttempts: 3 } as const

/**
 * How many jobs one job may start (`perJob`, over all its runs), and how many levels a chain of jobs
 * that start jobs may go below the job that began it (`depth`). They stop runaway loops.
 */
export const DEFAULT_CHILD_LIMITS = { perJob: 1000, depth: 10 } as const

/** Base wait before the first retry; doubles on each further retry. */
const RETRY_BASE_MS = 500
const DEFAULT_STOP_WAIT_MS = 2000
const FINISHED: JobStatus[] = ['succeeded', 'failed', 'cancelled']

export type RunnerEvent =
  | { type: 'job'; job: Job }
  | { type: 'progress'; jobId: JobId; message: string; data?: unknown }
  | { type: 'approval'; approval: Approval }
  | DataEvent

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
  /** Removes secrets from an error before it is stored in `job.error`. */
  redact?: (text: string) => string
  /** Removes source keys from what a handler reports or saves through its context. */
  scrub?: <T>(value: T) => T
  /** The app's folder, settings and source keys. Tests may leave it out. */
  host?: AppHost
  /** How long `stop()` waits for a handler that ignores its signal. Defaults to 2 seconds. */
  stopWaitMs?: number
  /** Limits on jobs that start jobs. Defaults to `DEFAULT_CHILD_LIMITS`. */
  childLimits?: { perJob?: number; depth?: number }
  /**
   * How many jobs may run at the same time. It is read each time a job could start, so a new value
   * counts for the next job; running jobs are never stopped because of it. Defaults to 1.
   */
  concurrency?: () => number
}

export interface JobRunner {
  /** Validates `input` with the handler's schema and stores a `queued` job. */
  enqueue(module: ModuleId, type: string, input: unknown): JobId
  /**
   * Runs queued jobs, oldest first and up to `concurrency` at the same time, until none is queued
   * or running. A call while jobs run makes the runner look for queued jobs again, and returns the
   * same promise. It rejects if the runner itself failed, not when a job failed.
   */
  tick(): Promise<void>
  /**
   * Records and audits the researcher's answer, emits the resolved approval and re-queues the job
   * if it was waiting. Throws if the approval's job was cancelled or the approval is already
   * resolved.
   */
  respond(approvalId: ApprovalId, r: ApprovalAnswer): void
  /**
   * Cancels a job that has not finished; it never runs again. Jobs it started stay as they are. Its pending approvals become
   * `rejected` with response `{ reason: 'Job cancelled', by: 'system' }` and are emitted.
   */
  cancel(jobId: JobId): void
  /**
   * Crash recovery: jobs left `running` by a previous session go back to `queued`, consuming an
   * attempt, or become `failed` if they have no attempts left. A failed job's pending approvals
   * become `rejected` with response `{ reason: 'Job failed', by: 'system' }`.
   */
  recover(): void
  /**
   * Stops for good, before the project is closed. A running job is aborted, keeps its checkpoint and
   * goes back to `queued` without using an attempt. Resolves once its handler has ended, or after
   * `stopWaitMs`. Afterwards nothing runs: `tick` does nothing and changes are refused.
   */
  stop(): Promise<void>
  list(): Job[]
  listApprovals(status?: Approval['status']): Approval[]
}

type JobRow = typeof coreJobs.$inferSelect
type Limits = { maxSteps: number; maxMs: number; maxAttempts: number }

const toJob = ({ parentKey: _key, ...row }: JobRow): Job => ({
  ...row,
  id: row.id as JobId,
  parentJobId: row.parentJobId as JobId | null,
})
const messageOf = (e: unknown): string =>
  describeModelError(e) ?? (e instanceof Error ? e.message : String(e))

/**
 * Throws if a module handles a job of `sharedJobs` (in `@libre/contracts`) that is not its own, or
 * with another input schema than the one there. Other areas start these jobs with `sharedJob()`,
 * which checks their input against that schema, so the owner must use exactly the same one.
 */
export function checkSharedJobs(modules: readonly FeatureModule[]): void {
  for (const m of modules) {
    for (const h of m.jobs) {
      if (!Object.hasOwn(sharedJobs, h.type)) continue
      const shared = sharedJobs[h.type as keyof typeof sharedJobs]
      if (shared.module !== m.id) {
        throw new Error(
          `Job "${h.type}" belongs to module "${shared.module}", so "${m.id}" may not handle it`,
        )
      }
      if (h.input !== shared.input) {
        throw new Error(
          `Job "${h.type}" in "${m.id}" must use its input schema from sharedJobs in @libre/contracts`,
        )
      }
    }
  }
}

/**
 * Job runner. It runs up to `concurrency` jobs at the same time, in one thread: their handlers take
 * turns at each `await`, and every database statement runs on the one connection. Approvals use a replay model: a handler that asks for an approval
 * that is not answered yet is unwound with `PauseForApproval` and the job waits; once answered the
 * job is re-queued and the handler runs again from the start, skipping finished work via its
 * checkpoint, and the same approval key now returns the stored outcome.
 *
 * Limits: `steps` is cumulative per job (persisted, never reset) and checked against `maxSteps`.
 * `maxMs` is wall time per handler run. `attempts` counts consumed attempts: the first run, each
 * retry after an error and each crash-resume, but not a re-run after an approval is answered or
 * after a clean `stop()`.
 * `recover()` fails an orphaned job that has no attempts left.
 */
export function createJobRunner(opts: JobRunnerOptions): JobRunner {
  const { project, ports } = opts
  const db = project.db
  /** A throwing listener must never break the runner or strand a job in `running`. */
  const emit = (e: RunnerEvent): void => {
    try {
      opts.emit(e)
    } catch {
      // Ignored on purpose: events are notifications, the database is the source of truth.
    }
  }
  const now = opts.now ?? Date.now
  const redact = opts.redact ?? ((text: string) => text)
  const scrub = opts.scrub ?? (<T>(value: T) => value)
  const maxChildren = opts.childLimits?.perJob ?? DEFAULT_CHILD_LIMITS.perJob
  const maxDepth = opts.childLimits?.depth ?? DEFAULT_CHILD_LIMITS.depth

  let stopping: Promise<void> | null = null
  let stopped = false
  let interruptWaits = () => {}
  const stopRequested = new Promise<void>((resolve) => {
    interruptWaits = resolve
  })
  const sleep = (ms: number) => Promise.race([(opts.sleep ?? defaultSleep)(ms), stopRequested])
  /** Handlers that have not returned yet, including those whose outcome no longer counts. */
  const liveHandlers = new Set<Promise<unknown>>()

  function assertNotStopped(): void {
    if (stopped) throw new Error('The job runner is stopped')
  }

  const handlerKey = (module: ModuleId, type: string) => `${module}:${type}`
  checkSharedJobs(opts.modules)
  const handlers = new Map<string, JobHandler<unknown>>()
  for (const m of opts.modules) {
    for (const h of m.jobs) {
      const key = handlerKey(m.id, h.type)
      if (handlers.has(key)) throw new Error(`Duplicate job handler "${h.type}" in "${m.id}"`)
      handlers.set(key, h)
    }
  }

  /** Jobs being worked on, also while they wait between retries. Each settles when its job is done with. */
  const inFlight = new Map<JobId, Promise<void>>()
  /** Aborts each handler run in progress (cancel, time limit or stop). */
  const activeRuns = new Map<JobId, AbortController>()
  /** The loop that starts jobs, while it runs. */
  let draining: Promise<void> | null = null
  /** Set by `tick`, so the loop looks for queued jobs once more before it ends. */
  let rerun = false
  /** Wakes the loop while it waits for a job to end, so that it can start more. */
  let wakeLoop = () => {}

  /** How many jobs may run now. A broken setting must not stop jobs from running at all. */
  function limit(): number {
    let n = 1
    try {
      n = opts.concurrency?.() ?? 1
    } catch {
      // Ignored on purpose: one job at a time is always safe.
    }
    return Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1
  }

  function readJob(id: JobId): Job | undefined {
    const row = db.select().from(coreJobs).where(eq(coreJobs.id, id)).get()
    return row && toJob(row)
  }

  function emitJob(id: JobId): void {
    const job = readJob(id)
    if (job) emit({ type: 'job', job })
  }

  function emitApproval(id: ApprovalId): void {
    const approval = getApproval(db, id)
    if (approval) emit({ type: 'approval', approval })
  }

  /** Moves the job to `to` only if it is currently in one of `from`. Emits on change. */
  function transition(
    id: JobId,
    from: JobStatus[],
    to: Exclude<JobStatus, 'failed'>,
    extra: Partial<Pick<JobRow, 'error' | 'attempts'>> = {},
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

  /** Fails the job if it is in one of `from`, and closes its pending approvals. */
  function fail(id: JobId, from: JobStatus[], error: string): void {
    const closed = project.sqlite.transaction(() => {
      const t = now()
      const result = db
        .update(coreJobs)
        .set({ status: 'failed', error: redact(error), updatedAt: t })
        .where(and(eq(coreJobs.id, id), inArray(coreJobs.status, from)))
        .run()
      if (result.changes === 0) return null
      const approvals = closeApprovals(db, id, FAILED_RESPONSE, t)
      const job = readJob(id)
      if (job && approvals.length > 0) {
        writeAudit(db, {
          id: crypto.randomUUID(),
          ts: t,
          actor: 'system',
          module: job.module,
          action: 'job.failed',
          jobId: id,
          model: null,
          promptHash: null,
          detail: { closedApprovals: approvals },
        })
      }
      return approvals
    })()
    if (closed === null) return
    emitJob(id)
    for (const approvalId of closed) emitApproval(approvalId)
  }

  /** Throws if this job cannot be stored. */
  function checkRequest(module: ModuleId, type: string, input: unknown): void {
    const handler = handlers.get(handlerKey(module, type))
    if (handler) {
      handler.input.parse(input)
      return
    }
    // A shared job may be asked for before its owner has built it. It then fails by itself when its
    // turn comes, instead of failing the one who asked.
    const shared = Object.hasOwn(sharedJobs, type)
      ? sharedJobs[type as keyof typeof sharedJobs]
      : undefined
    if (shared?.module !== module) {
      throw new Error(`Unknown job type "${type}" for module "${module}"`)
    }
    shared.input.parse(input)
  }

  function insertJob(
    { module, type, input }: { module: ModuleId; type: string; input: unknown },
    parent: { id: JobId; key: string } | null,
  ): JobId {
    const id = JobIdSchema.parse(newId('job'))
    const t = now()
    db.insert(coreJobs)
      .values({
        id,
        module,
        type,
        status: 'queued',
        // A plain null would be an empty column, which this one may not be.
        input: input ?? sql`'null'`,
        checkpoint: null,
        attempts: 0,
        steps: 0,
        error: null,
        createdAt: t,
        updatedAt: t,
        parentJobId: parent?.id ?? null,
        parentKey: parent?.key ?? null,
      })
      .run()
    emitJob(id)
    return id
  }

  /** Throws `ChildLimitError` if `parent` may not start one more job. */
  function checkChildLimits(parent: Job): void {
    const started =
      db
        .select({ n: sql<number>`count(*)` })
        .from(coreJobs)
        .where(eq(coreJobs.parentJobId, parent.id))
        .get()?.n ?? 0
    if (started >= maxChildren) {
      throw new ChildLimitError(
        `Job ${parent.id} has already started ${started} jobs, the most one job may start`,
      )
    }
    // The new job would be one level below `parent`. Count the levels above it.
    let levels = 0
    let above: string | null = parent.parentJobId ?? null
    while (above !== null) {
      levels++
      if (levels >= maxDepth) {
        throw new ChildLimitError(
          `Job ${parent.id} may not start a job: jobs that start jobs may go at most ${maxDepth} levels deep`,
        )
      }
      const row: { parent: string | null } | undefined = db
        .select({ parent: coreJobs.parentJobId })
        .from(coreJobs)
        .where(eq(coreJobs.id, above))
        .get()
      above = row?.parent ?? null
    }
  }

  /** The job that `parent` started with this key, starting it if there is none yet. */
  function startChild(parent: Job, key: string, request: EnqueueRequest): JobId {
    const existing = db
      .select({ id: coreJobs.id })
      .from(coreJobs)
      .where(and(eq(coreJobs.parentJobId, parent.id), eq(coreJobs.parentKey, key)))
      .get()
    if (existing) return existing.id as JobId
    checkChildLimits(parent)
    const { module, type } = request
    const input = scrub(request.input)
    checkRequest(module, type, input)
    // One insert, so a crash leaves either no job or the whole job. `drain` runs it, at once if
    // fewer jobs than the limit are running.
    const id = insertJob({ module, type, input }, { id: parent.id, key })
    wakeLoop()
    return id
  }

  function patchJob(
    id: JobId,
    patch: Partial<Pick<JobRow, 'checkpoint' | 'steps' | 'attempts'>>,
  ): void {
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
    isRetry: boolean,
  ): Promise<unknown> {
    const jobId = job.id
    if (stopped) throw new JobStoppedError(jobId)
    const current = readJob(jobId)
    // Cancelled (or recovered) while waiting for this retry.
    if (current?.status !== 'running') throw new JobCancelledError(jobId)
    if (isRetry) patchJob(jobId, { attempts: current.attempts + 1 })

    const controller = new AbortController()
    const { signal } = controller
    activeRuns.set(jobId, controller)
    let steps = current.steps
    let closed = false
    // The first pause or step-limit signal wins even if the handler catches it.
    let fatal: Error | null = null

    let lastProgress: { message: string; data?: ProgressData } = { message: 'Working' }
    const models = watchModels(opts.models, {
      onWait: (modelId, minutes) => {
        if (closed) return
        const waiting = `waiting for ${modelId}, ${minutes} min`
        emit({
          type: 'progress',
          jobId,
          message: `${lastProgress.message} (${waiting})`,
          ...(lastProgress.data ? { data: lastProgress.data } : {}),
        })
      },
      onFail: (ref, e, seconds) => {
        if (closed) return
        writeAudit(db, {
          id: crypto.randomUUID(),
          ts: now(),
          module: job.module,
          jobId,
          actor: 'system',
          action: 'model.call_failed',
          model: ref,
          promptHash: null,
          detail: { reason: scrub(messageOf(e)), seconds },
        })
      },
    })

    const assertOpen = () => {
      if (closed) throw new Error(`Job ${jobId}: context used after its run ended`)
    }
    const assertRunning = () => {
      assertOpen()
      if (signal.aborted) throw signal.reason
    }

    // The shared part keeps `settings` as a getter, so it always shows the newest settings.
    const own: Omit<JobContext, keyof ReturnType<typeof createBaseContext>> = {
      jobId,
      ports,
      signal,
      progress(message, data) {
        assertOpen()
        lastProgress = { message: scrub(message), data: scrub(data) as ProgressData | undefined }
        emit({ type: 'progress', jobId, ...lastProgress })
      },
      dataChanged(topic) {
        assertOpen()
        emit({
          type: 'data',
          module: job.module,
          ...(topic === undefined ? {} : { topic: scrub(topic) }),
        })
      },
      enqueue(key, request) {
        assertRunning()
        try {
          return startChild(job, scrub(key), request)
        } catch (e) {
          // Like the step limit: the job fails for good, even if the handler catches this.
          if (e instanceof ChildLimitError) {
            fatal ??= e
            throw fatal
          }
          throw e
        }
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
        patchJob(jobId, { checkpoint: scrub(value ?? null) })
      },
      approval<T>(key: string, kind: ApprovalKind, payload: unknown): ApprovalOutcome<T> {
        assertRunning()
        const { approval, created } = findOrCreateApproval(db, {
          jobId,
          key: scrub(key),
          kind,
          payload: scrub(payload),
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
        const entry = { ...e, detail: scrub(e.detail) }
        writeAudit(db, { ...entry, id: crypto.randomUUID(), ts: now(), module: job.module, jobId })
      },
    }
    const ctx: JobContext = Object.assign(createBaseContext({ ...opts, models }), own)

    const timer =
      limits.maxMs <= MAX_TIMER_MS
        ? setTimeout(() => controller.abort(new TimeLimitError(limits.maxMs)), limits.maxMs)
        : undefined
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    // A handler that ignores its signal keeps running after the race is lost; swallow its outcome.
    const run = (async () => handler.run(ctx, input))()
    liveHandlers.add(run)
    const ended = () => void liveHandlers.delete(run)
    run.then(ended, ended)

    try {
      const result = await Promise.race([run, aborted])
      if (fatal) throw fatal
      return result
    } catch (e) {
      throw fatal ?? e
    } finally {
      closed = true
      clearTimeout(timer)
      activeRuns.delete(jobId)
    }
  }

  async function runJob(job: Job): Promise<void> {
    const handler = handlers.get(handlerKey(job.module, job.type))
    if (!handler) {
      const name = `"${job.type}" for module "${job.module}"`
      const message = Object.hasOwn(sharedJobs, job.type)
        ? `${name} is not available yet`
        : `Unknown job type ${name}`
      fail(job.id, ['queued'], message)
      return
    }
    if (!transition(job.id, ['queued'], 'running')) return

    const parsed = handler.input.safeParse(job.input)
    if (!parsed.success) {
      fail(job.id, ['running'], parsed.error.message)
      return
    }
    const limits: Limits = {
      maxSteps: handler.limits?.maxSteps ?? DEFAULT_LIMITS.maxSteps,
      maxMs: handler.limits?.maxMs ?? DEFAULT_LIMITS.maxMs,
      maxAttempts: handler.limits?.maxAttempts ?? DEFAULT_LIMITS.maxAttempts,
    }

    // The first run consumes an attempt. Re-runs after an approval continue that attempt, and a
    // crash-resume already consumed one in `recover()`. Retries get whatever attempts remain.
    const used = Math.max(job.attempts, 1)
    if (job.attempts === 0) patchJob(job.id, { attempts: 1 })

    try {
      await withRetry((attempt) => runAttempt(job, handler, parsed.data, limits, attempt > 0), {
        maxAttempts: Math.max(1, limits.maxAttempts - used + 1),
        baseMs: RETRY_BASE_MS,
        sleep,
        // Without this the job seems to start over for no reason.
        onRetry: (e) => {
          const reason = scrub(messageOf(e))
          const attempt = readJob(job.id)?.attempts ?? used
          emit({
            type: 'progress',
            jobId: job.id,
            message: `Try ${attempt} of ${limits.maxAttempts} stopped: ${reason} Trying again.`,
          })
          writeAudit(db, {
            id: crypto.randomUUID(),
            ts: now(),
            module: job.module,
            jobId: job.id,
            actor: 'system',
            action: 'job.retry',
            model: null,
            promptHash: null,
            detail: { attempt, of: limits.maxAttempts, reason },
          })
        },
      })
      transition(job.id, ['running'], 'succeeded', { error: null })
    } catch (e) {
      if (e instanceof PauseForApproval) {
        // The researcher may have answered while the handler was still unwinding; then the job
        // must run again now instead of waiting for an answer that already came.
        const answered = getApproval(db, e.approvalId)?.status !== 'pending'
        transition(job.id, ['running'], answered ? 'queued' : 'waiting_approval')
      } else if (e instanceof JobStoppedError) {
        // `attempts` is already counted, so the next session continues the same attempt.
        transition(job.id, ['running'], 'queued')
      } else {
        // No-op when the job was cancelled meanwhile: it stays cancelled.
        fail(job.id, ['running'], messageOf(e))
      }
    }
  }

  /** The oldest queued job that is not being worked on already. */
  function nextQueued(): Job | undefined {
    const busy = [...inFlight.keys()]
    const row = db
      .select()
      .from(coreJobs)
      .where(
        and(
          eq(coreJobs.status, 'queued'),
          busy.length === 0 ? undefined : notInArray(coreJobs.id, busy),
        ),
      )
      .orderBy(asc(coreJobs.createdAt), asc(sql`rowid`))
      .limit(1)
      .get()
    return row && toJob(row)
  }

  /** Starts queued jobs until `limit()` of them are being worked on. */
  function fill(errors: unknown[]): void {
    while (!stopped && inFlight.size < limit()) {
      const next = nextQueued()
      if (!next) return
      const work = runJob(next)
        .catch((e: unknown) => void errors.push(e))
        .finally(() => {
          inFlight.delete(next.id)
          wakeLoop()
        })
      inFlight.set(next.id, work)
    }
  }

  /** Runs jobs until none is queued or being worked on. Rejects with the runner's first own error. */
  async function drain(): Promise<void> {
    const errors: unknown[] = []
    for (;;) {
      fill(errors)
      if (inFlight.size === 0) break
      // Wakes when a job ends, a job starts another, or `tick` is called.
      await new Promise<void>((resolve) => {
        wakeLoop = resolve
      })
    }
    wakeLoop = () => {}
    if (errors.length > 0) throw errors[0]
  }

  async function shutDown(): Promise<void> {
    interruptWaits()
    for (const [jobId, controller] of activeRuns) controller.abort(new JobStoppedError(jobId))
    // The loop ends by itself now: its handlers were aborted and their waits were interrupted.
    await draining?.catch(() => {})
    let timer: NodeJS.Timeout | undefined
    const waitedLongEnough = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, opts.stopWaitMs ?? DEFAULT_STOP_WAIT_MS)
    })
    await Promise.race([Promise.allSettled(liveHandlers), waitedLongEnough])
    clearTimeout(timer)
  }

  return {
    enqueue(module, type, input) {
      assertNotStopped()
      checkRequest(module, type, input)
      return insertJob({ module, type, input }, null)
    },

    tick() {
      if (stopped) return Promise.resolve()
      rerun = true
      wakeLoop()
      draining ??= (async () => {
        try {
          // `rerun` is checked with no await before `draining` is cleared, so no call is lost.
          while (rerun && !stopped) {
            rerun = false
            await drain()
          }
        } finally {
          draining = null
        }
      })()
      return draining
    },

    respond(approvalId, r) {
      assertNotStopped()
      const { id: _id, ...answer } = ApprovalResponseSchema.parse({ ...r, id: approvalId })
      // All statements run on the one better-sqlite3 connection, so they share this transaction.
      const { jobId, requeued } = project.sqlite.transaction(() => {
        const approval = getApproval(db, approvalId)
        if (!approval) throw new Error(`Approval ${approvalId} not found`)
        const job = readJob(approval.jobId)
        if (!job) throw new Error(`Approval ${approvalId} belongs to missing job ${approval.jobId}`)
        if (job.status === 'cancelled') {
          throw new Error(`Approval ${approvalId} cannot be answered: its job was cancelled`)
        }
        if (approval.status !== 'pending') {
          throw new Error(`Approval ${approvalId} is already resolved (${approval.status})`)
        }
        const t = now()
        db.update(coreApprovals)
          .set({ status: answer.decision, response: answer, respondedAt: t })
          .where(eq(coreApprovals.id, approvalId))
          .run()
        writeAudit(db, {
          id: crypto.randomUUID(),
          ts: t,
          actor: 'researcher',
          module: job.module,
          action: `approval.${answer.decision}`,
          jobId: job.id,
          model: null,
          promptHash: null,
          detail: {
            approvalId,
            key: approval.key,
            kind: approval.kind,
            ...('value' in answer && answer.value !== undefined ? { value: answer.value } : {}),
            ...('reason' in answer && answer.reason !== undefined ? { reason: answer.reason } : {}),
          },
        })
        const moved = db
          .update(coreJobs)
          .set({ status: 'queued', updatedAt: t })
          .where(and(eq(coreJobs.id, job.id), eq(coreJobs.status, 'waiting_approval')))
          .run()
        return { jobId: job.id, requeued: moved.changes > 0 }
      })()
      emitApproval(approvalId)
      if (requeued) emitJob(jobId)
    },

    cancel(jobId) {
      assertNotStopped()
      const job = readJob(jobId)
      if (!job) throw new Error(`Job ${jobId} not found`)
      if (FINISHED.includes(job.status)) return

      const closed = project.sqlite.transaction(() => {
        const t = now()
        db.update(coreJobs)
          .set({ status: 'cancelled', updatedAt: t })
          .where(eq(coreJobs.id, jobId))
          .run()
        // Pending approvals of a cancelled job are no longer actionable.
        const pending = closeApprovals(db, jobId, CANCELLED_RESPONSE, t)
        writeAudit(db, {
          id: crypto.randomUUID(),
          ts: t,
          actor: 'system',
          module: job.module,
          action: 'job.cancelled',
          jobId,
          model: null,
          promptHash: null,
          detail: { cancelledApprovals: pending },
        })
        return pending
      })()
      emitJob(jobId)
      for (const id of closed) emitApproval(id)
      activeRuns.get(jobId)?.abort(new JobCancelledError(jobId))
    },

    recover() {
      assertNotStopped()
      const orphans = db
        .select()
        .from(coreJobs)
        .where(eq(coreJobs.status, 'running'))
        .all()
        .map(toJob)
      for (const job of orphans) {
        if (inFlight.has(job.id)) continue
        const handler = handlers.get(handlerKey(job.module, job.type))
        const maxAttempts = handler?.limits?.maxAttempts ?? DEFAULT_LIMITS.maxAttempts
        if (job.attempts >= maxAttempts) {
          fail(
            job.id,
            ['running'],
            `Job crashed or was interrupted after using all ${job.attempts} attempts`,
          )
        } else {
          // Resuming after a crash consumes an attempt.
          transition(job.id, ['running'], 'queued', { attempts: job.attempts + 1 })
        }
      }
    },

    stop() {
      stopped = true
      stopping ??= shutDown()
      return stopping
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
