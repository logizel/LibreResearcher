import { Button, featureCall, invoke, useFeatureCall, useJobs } from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import type { PaperListAnswer, PaperListRow } from '../types'

const FINISHED = new Set(['succeeded', 'failed', 'cancelled'])
type Filter = 'all' | 'undecided' | 'included' | 'excluded'

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function matches(row: PaperListRow, filter: Filter): boolean {
  if (filter === 'undecided') return row.included === null
  if (filter === 'included') return row.included === true
  if (filter === 'excluded') return row.included === false
  return true
}

/**
 * The screening view. It shows the agent's suggestion with its reason next to each paper, and lets
 * the researcher include or exclude the paper. The agent runs as a job and asks for one approval.
 */
export function Screening() {
  const { data, error, loading } = useFeatureCall<PaperListAnswer>(
    'literature',
    'papers.list',
    {},
    { topics: ['papers'] },
  )
  const jobs = useJobs()
  const [filter, setFilter] = useState<Filter>('all')
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const screening = jobs.some(
    (job) => job.type === 'literature.screen' && !FINISHED.has(job.status),
  )

  async function run(action: () => Promise<unknown>): Promise<void> {
    setActionError(null)
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setActionError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const decide = (paperId: string, decision: 'include' | 'exclude') =>
    run(() => featureCall('literature', 'papers.decide', { paperId, decision }))

  const askAgent = () =>
    run(() =>
      invoke('jobs:enqueue', { module: 'literature', type: 'literature.screen', input: {} }),
    )

  const shown = data?.papers.filter((row) => matches(row, filter)) ?? []

  return (
    <section className="lit-screening">
      <h1>Screening</h1>
      {(error ?? actionError) && <p role="alert">{error ?? actionError}</p>}

      <div className="lit-actions">
        <Button disabled={busy || screening} onClick={askAgent}>
          Ask the screening agent
        </Button>
        {screening && <span className="lit-running">The screening agent is running.</span>}
      </div>

      <div className="lit-filters">
        {(
          [
            ['all', 'All'],
            ['undecided', 'Undecided'],
            ['included', 'Included'],
            ['excluded', 'Excluded'],
          ] as const
        ).map(([name, label]) => (
          <Button
            key={name}
            variant={filter === name ? 'primary' : 'default'}
            onClick={() => setFilter(name)}
          >
            {label}
          </Button>
        ))}
      </div>

      {!data && <p>{loading ? 'Loading…' : 'No papers yet.'}</p>}
      {data && shown.length === 0 && <p>No papers in this view.</p>}

      {shown.map((row) => (
        <article key={row.paper.id} className="lit-screening-card">
          <header>
            <Link to={`/literature/paper/${row.paper.id}`}>{row.paper.title}</Link>
            <span className="lit-paper__meta">{row.paper.year}</span>
            <span className="lit-paper__state">
              {row.included === null ? 'undecided' : row.included ? 'included' : 'excluded'}
            </span>
          </header>
          {row.agent && (
            <p className="lit-suggestion">
              Agent suggests {row.agent.decision}: {row.agent.reason}
            </p>
          )}
          {row.researcher && (
            <p className="lit-researcher">
              You chose {row.researcher.decision}: {row.researcher.reason}
            </p>
          )}
          <div className="lit-paper__actions">
            <Button disabled={busy} onClick={() => decide(row.paper.id, 'include')}>
              Include {row.paper.title}
            </Button>
            <Button disabled={busy} onClick={() => decide(row.paper.id, 'exclude')}>
              Exclude {row.paper.title}
            </Button>
          </div>
        </article>
      ))}
    </section>
  )
}
