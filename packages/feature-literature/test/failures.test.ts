import type { SearchLogEntry } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { failureLines, sourceHealth } from '../src/sources/failures'

const entry = (source: SearchLogEntry['source'], resultCount: number, error?: string) =>
  ({ source, query: 'grokking', resultCount, ts: 1, ...(error ? { error } : {}) }) as SearchLogEntry

describe('failures per source', () => {
  // The first grokking run: two of eighteen searches worked, and the screen said "120 results".
  const log = [
    ...Array.from({ length: 16 }, () => entry('semanticscholar', 0, 'HTTP 429')),
    entry('semanticscholar', 60),
    entry('semanticscholar', 60),
    entry('openalex', 200),
  ]

  it('counts the searches that failed, with the reason', () => {
    expect(failureLines(log)).toEqual([
      expect.stringMatching(/^Semantic Scholar: 16 of 18 searches failed \(HTTP 429\)$/),
    ])
    expect(sourceHealth(log)[0]).toMatchObject({ source: 'openalex', failed: 0 })
  })
})
