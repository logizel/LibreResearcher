import type { EvidenceCell } from '@libre/contracts'
import {
  Alert,
  Badge,
  Button,
  Card,
  invoke,
  LoadingState,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import type { EvidencePaper, EvidenceTable } from '../types'

const COLUMNS = [
  ['method', 'Method'],
  ['dataset', 'Dataset'],
  ['metric', 'Metric'],
  ['result', 'Result'],
] as const

function cellFor(cells: EvidenceCell[], column: EvidenceCell['column']): EvidenceCell | undefined {
  return cells.find((cell) => cell.column === column)
}

/** Jobs that are still to finish, as opposed to succeeded, failed or cancelled. */
const LIVE = new Set(['queued', 'running', 'waiting_approval'])

/** A paper needs evidence while none of its cells is confirmed. */
const needsEvidence = (paper: EvidencePaper) => !paper.cells.some((cell) => cell.confirmed)

/** The evidence table. Each cell links to its passage in the PDF. */
export function Evidence() {
  const { data, error, loading } = useFeatureCall<EvidenceTable>(
    'literature',
    'evidence.list',
    {},
    { topics: ['evidence', 'papers'] },
  )
  const jobs = useJobs()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const extraction = jobs.find((job) => job.type === 'literature.extract' && LIVE.has(job.status))
  const missing = data?.papers.filter(needsEvidence).length ?? 0

  async function extract(): Promise<void> {
    setActionError(null)
    setBusy(true)
    try {
      await invoke('jobs:enqueue', { module: 'literature', type: 'literature.extract', input: {} })
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">Evidence</h1>
          <p className="text-text-muted">
            Method, dataset, metric, result — each cell links to its passage.
          </p>
        </div>
        {missing > 0 && !extraction && (
          <Button variant="primary" disabled={busy} onClick={extract}>
            Extract evidence
          </Button>
        )}
      </div>

      {(error ?? actionError) && <Alert variant="error">{error ?? actionError}</Alert>}
      {extraction?.status === 'waiting_approval' ? (
        <Alert>
          The suggested cells below wait for your approval, in the Assistant or under Approvals.
        </Alert>
      ) : extraction ? (
        <Alert>
          The agent is reading the PDFs and extracting the evidence. Cells appear here when it is
          done.
        </Alert>
      ) : (
        missing > 0 && (
          <Alert>
            {missing} included {missing === 1 ? 'paper has' : 'papers have'} no confirmed evidence
            yet. Extract evidence reads their PDFs and suggests the method, dataset, metric and
            result, each citing a passage. You confirm the cells in one approval.
          </Alert>
        )
      )}

      {!data &&
        (loading ? (
          <LoadingState label="Loading the evidence table" timer={false} />
        ) : (
          <p className="text-text-muted">No evidence yet.</p>
        ))}
      {data && data.papers.length === 0 && (
        <p className="text-text-muted">No included papers yet. Screen papers first.</p>
      )}

      {data?.papers.map((paper) => (
        <EvidenceCard key={paper.paperId} paper={paper} />
      ))}
    </section>
  )
}

/** Why a paper has no cells, when its PDF is the reason. */
function pdfNote(paper: EvidencePaper): string | null {
  if (paper.cells.length > 0) return null
  if (paper.pdfStatus === 'failed') {
    return `Its PDF could not be read${paper.pdfError ? `: ${paper.pdfError}` : ''}. Add the PDF by hand to extract evidence.`
  }
  if (paper.pdfStatus !== 'ok') return 'Its PDF has not been read yet.'
  return null
}

/** Records Table — CRM-style row with tags and status for each evidence paper. */
function EvidenceCard({ paper }: { paper: EvidencePaper }) {
  const confirmedCount = paper.cells.filter((c) => c.confirmed).length
  const totalCount = paper.cells.length
  const note = pdfNote(paper)

  return (
    <Card className="border-border hover:border-primary/50 transition-colors">
      <div className="p-4 border-b border-border">
        <div className="flex items-center gap-2">
          <Link
            to={`/literature/paper/${paper.paperId}`}
            className="font-semibold text-text hover:text-primary transition-colors"
          >
            {paper.title}
          </Link>
          <Badge variant="muted">
            {confirmedCount}/{totalCount} confirmed
          </Badge>
        </div>
        {note && <p className="mt-2 text-sm text-text-muted">{note}</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="text-text-muted border-b border-border">
              {COLUMNS.map(([column, label]) => (
                <th key={column} className="text-left pb-3">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border last:border-0">
              {COLUMNS.map(([column]) => {
                const cell = cellFor(paper.cells, column)
                return (
                  <td key={column} className="py-3">
                    {cell ? (
                      <>
                        <Link
                          to={`/literature/paper/${paper.paperId}?passage=${cell.passageId}`}
                          className="text-primary hover:underline font-medium"
                        >
                          {cell.value}
                        </Link>
                        {!cell.confirmed && (
                          <Badge variant="warning" className="ml-2">
                            suggested
                          </Badge>
                        )}
                      </>
                    ) : (
                      <span className="text-text-muted">—</span>
                    )}
                  </td>
                )
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  )
}
