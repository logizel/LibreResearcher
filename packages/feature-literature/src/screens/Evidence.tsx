import type { EvidenceCell } from '@libre/contracts'
import { Badge, Card, LoadingState, useFeatureCall } from '@libre/ui'
import { Link } from 'react-router'
import type { EvidenceTable } from '../types'

const COLUMNS = [
  ['method', 'Method'],
  ['dataset', 'Dataset'],
  ['metric', 'Metric'],
  ['result', 'Result'],
] as const

function cellFor(cells: EvidenceCell[], column: EvidenceCell['column']): EvidenceCell | undefined {
  return cells.find((cell) => cell.column === column)
}

/** The evidence table. Each cell links to its passage in the PDF. */
export function Evidence() {
  const { data, error, loading } = useFeatureCall<EvidenceTable>(
    'literature',
    'evidence.list',
    {},
    { topics: ['evidence'] },
  )

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text">Evidence</h1>
        <p className="text-text-muted">
          Method, dataset, metric, result — each cell links to its passage.
        </p>
      </div>

      {error && <div className="text-danger">{error}</div>}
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

/** Records Table — CRM-style row with tags and status for each evidence paper. */
function EvidenceCard({ paper }: { paper: NonNullable<EvidenceTable['papers']>[number] }) {
  const confirmedCount = paper.cells.filter((c) => c.confirmed).length
  const totalCount = paper.cells.length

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
