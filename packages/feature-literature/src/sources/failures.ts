import { type SearchLogEntry, SOURCE_LABELS } from '@libre/contracts'

export interface SourceHealth {
  source: SearchLogEntry['source']
  label: string
  searches: number
  results: number
  failed: number
  /** The reason most of its failed searches gave. */
  error?: string
}

/** What each source did in these searches, most results first. Safe for screens: no Node. */
export function sourceHealth(log: SearchLogEntry[]): SourceHealth[] {
  const bySource = new Map<string, SourceHealth & { reasons: Map<string, number> }>()
  for (const e of log) {
    const s = bySource.get(e.source) ?? {
      source: e.source,
      label: SOURCE_LABELS[e.source] ?? e.source,
      searches: 0,
      results: 0,
      failed: 0,
      reasons: new Map<string, number>(),
    }
    s.searches++
    s.results += e.resultCount
    if (e.error) {
      s.failed++
      s.reasons.set(e.error, (s.reasons.get(e.error) ?? 0) + 1)
    }
    bySource.set(e.source, s)
  }
  return [...bySource.values()]
    .map(({ reasons, ...s }) => {
      const error = [...reasons].sort((a, b) => b[1] - a[1])[0]?.[0]
      return { ...s, ...(error ? { error } : {}) }
    })
    .sort((a, b) => b.results - a.results)
}

/** "Semantic Scholar: 16 of 18 searches failed (HTTP 429)", one per source that failed. */
export const failureLines = (log: SearchLogEntry[]): string[] =>
  sourceHealth(log)
    .filter((s) => s.failed > 0)
    .sort((a, b) => b.failed / b.searches - a.failed / a.searches)
    .map(
      (s) =>
        `${s.label}: ${s.failed} of ${s.searches} searches failed${s.error ? ` (${s.error.replace(/\.$/, '')})` : ''}`,
    )

/** Whether a source was only busy, so that the same search may work a little later. */
export const isBusy = (message: string): boolean => /HTTP 429|HTTP 503/.test(message)
