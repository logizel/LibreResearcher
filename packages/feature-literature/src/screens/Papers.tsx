import { Button, featureCall, invoke, useFeatureCall, useJobs } from '@libre/ui'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { PaperListAnswer } from '../types'

const FINISHED = new Set(['succeeded', 'failed', 'cancelled'])

interface ProgressLine {
  jobId: string
  message: string
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Live progress messages of the literature jobs, newest last. */
function useLiteratureProgress(): ProgressLine[] {
  const [lines, setLines] = useState<ProgressLine[]>([])
  useEffect(
    () =>
      window.libre.on('jobs:progress', ({ jobId, message }) =>
        setLines((old) => [...old.slice(-9), { jobId, message }]),
      ),
    [],
  )
  return lines
}

/**
 * The paper list. It shows what each source found, the state of each paper's PDF, and the
 * researcher's decision. Buttons start the plan, the PDF processing and the screening job.
 */
export function Papers() {
  const { data, error, loading } = useFeatureCall<PaperListAnswer>(
    'literature',
    'papers.list',
    {},
    { topics: ['papers'] },
  )
  const jobs = useJobs()
  const progress = useLiteratureProgress()
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const active = jobs.filter(
    (job) => job.type.startsWith('literature.') && !FINISHED.has(job.status),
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

  const enqueue = (type: string, input: unknown) =>
    run(() => invoke('jobs:enqueue', { module: 'literature', type, input }))

  const planSearch = () =>
    run(async () => {
      const project = await invoke('project:current')
      if (!project) throw new Error('Open a project first.')
      await invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.plan',
        input: {
          topic: project.topic,
          venue: project.venue,
          yearFrom: project.yearFrom,
          yearTo: project.yearTo,
        },
      })
    })

  const decide = (paperId: string, decision: 'include' | 'exclude') =>
    run(() => featureCall('literature', 'papers.decide', { paperId, decision }))

  return (
    <section className="lit-papers">
      <h1>Papers</h1>
      {(error ?? actionError) && <p role="alert">{error ?? actionError}</p>}

      <div className="lit-actions">
        <Button disabled={busy} onClick={planSearch}>
          Plan search
        </Button>
        <Button disabled={busy} onClick={() => enqueue('literature.process', {})}>
          Process PDFs
        </Button>
        <Button disabled={busy} onClick={() => enqueue('literature.screen', {})}>
          Screen papers
        </Button>
      </div>

      {active.length > 0 && (
        <p className="lit-running">Running: {active.map((job) => job.type).join(', ')}</p>
      )}
      {progress.length > 0 && (
        <ol className="lit-progress-log" aria-live="polite">
          {progress.map((line, i) => (
            // Messages are append-only and have no id, so the position is the identity.
            // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
            <li key={i}>{line.message}</li>
          ))}
        </ol>
      )}

      {!data && <p>{loading ? 'Loading…' : 'No papers yet.'}</p>}
      {data && data.papers.length === 0 && <p>No papers yet. Plan a search first.</p>}

      {data && data.searchLog.length > 0 && (
        <table className="lit-search-log">
          <thead>
            <tr>
              <th>Source</th>
              <th>Query</th>
              <th>Results</th>
            </tr>
          </thead>
          <tbody>
            {data.searchLog.map((entry, i) => (
              // The same source and query can appear again after a re-run.
              // biome-ignore lint/suspicious/noArrayIndexKey: log rows have no id
              <tr key={i}>
                <td>{entry.source}</td>
                <td>{entry.query}</td>
                <td>{entry.resultCount} results</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {data && data.papers.length > 0 && (
        <ul className="lit-paper-list">
          {data.papers.map((row) => (
            <li key={row.paper.id} className="lit-paper">
              <Link to={`/literature/paper/${row.paper.id}`}>{row.paper.title}</Link>
              <span className="lit-paper__meta">
                {row.paper.year}
                {row.paper.venue ? ` · ${row.paper.venue}` : ''}
              </span>
              <span className="lit-sources">{row.paper.sources.join(', ')}</span>
              <span className="lit-paper__state">
                {row.included === null ? 'undecided' : row.included ? 'included' : 'excluded'}
              </span>
              <span className="lit-paper__pdf">{row.pdfStatus ?? 'no PDF'}</span>
              <span className="lit-paper__actions">
                <Button disabled={busy} onClick={() => decide(row.paper.id, 'include')}>
                  Include {row.paper.title}
                </Button>
                <Button disabled={busy} onClick={() => decide(row.paper.id, 'exclude')}>
                  Exclude {row.paper.title}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
