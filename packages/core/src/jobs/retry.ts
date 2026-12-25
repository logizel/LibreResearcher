import type { JobId } from '@libre/contracts'
import { PauseForApproval } from './approvals'

/** A run called `ctx.step()` more often than its `maxSteps` limit allows. Not retried. */
export class StepLimitError extends Error {
  readonly maxSteps: number

  constructor(maxSteps: number) {
    super(`Step limit of ${maxSteps} exceeded`)
    this.name = 'StepLimitError'
    this.maxSteps = maxSteps
  }
}

/** A run took longer than its `maxMs` limit. Not retried. */
export class TimeLimitError extends Error {
  readonly maxMs: number

  constructor(maxMs: number) {
    super(`Time limit of ${maxMs} ms exceeded`)
    this.name = 'TimeLimitError'
    this.maxMs = maxMs
  }
}

/**
 * A job tried to start more jobs than one job may, or a chain of jobs that start jobs grew too deep.
 * It stops runaway loops. Not retried.
 */
export class ChildLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChildLimitError'
  }
}

/** The researcher cancelled the job. It is `ctx.signal.reason` after a cancel. Not retried. */
export class JobCancelledError extends Error {
  readonly jobId: JobId

  constructor(jobId: JobId) {
    super(`Job ${jobId} was cancelled`)
    this.name = 'JobCancelledError'
    this.jobId = jobId
  }
}

/**
 * The runner was stopped while the job ran. It is `ctx.signal.reason` then. The job goes back to
 * `queued` and continues the same attempt in the next session.
 */
export class JobStoppedError extends Error {
  readonly jobId: JobId

  constructor(jobId: JobId) {
    super(`Job ${jobId} was interrupted because the project was closed`)
    this.name = 'JobStoppedError'
    this.jobId = jobId
  }
}

/** Limits, cancellation, stopping and approval pauses end a run for good; anything else may be transient. */
export function isRetryable(e: unknown): boolean {
  return !(
    e instanceof StepLimitError ||
    e instanceof TimeLimitError ||
    e instanceof ChildLimitError ||
    e instanceof JobCancelledError ||
    e instanceof JobStoppedError ||
    e instanceof PauseForApproval
  )
}

export const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Calls `fn` until it resolves, up to `maxAttempts` times, waiting `baseMs * 2 ** attempt` after
 * failed attempt number `attempt` (0-based). Errors that `isRetryable` rejects are thrown at once.
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  {
    maxAttempts = 3,
    baseMs = 500,
    sleep = defaultSleep,
    onRetry,
  }: {
    maxAttempts?: number
    baseMs?: number
    sleep?: (ms: number) => Promise<void>
    /** Called before each wait, with the error that ended the attempt. */
    onRetry?: (e: unknown) => void
  } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt)
    } catch (e) {
      if (!isRetryable(e) || attempt + 1 >= maxAttempts) throw e
      onRetry?.(e)
      await sleep(baseMs * 2 ** attempt)
    }
  }
}
