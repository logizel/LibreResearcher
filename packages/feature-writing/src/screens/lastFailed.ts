import type { Job } from '@libre/contracts'

/**
 * The newest job of a type, if it failed. Jobs come oldest first, so an older failure stays in the
 * list after a later job of the same type succeeded; that one is out of date and not shown.
 */
export function lastFailed(jobs: Job[], type: string): Job | undefined {
  const newest = [...jobs].reverse().find((j) => j.type === type)
  return newest?.status === 'failed' ? newest : undefined
}
