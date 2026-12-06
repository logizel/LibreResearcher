import type { EvidenceCell } from '@libre/contracts'
import { useFeatureCall } from '@libre/ui'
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

/**
 * The evidence table. Each cell links to the exact passage that supports it, so the researcher can
 * check it in the PDF. A cell the researcher has not confirmed yet is marked `suggested`.
 */
export function Evidence() {
  const { data, error, loading } = useFeatureCall<EvidenceTable>(
    'literature',
    'evidence.list',
    {},
    { topics: ['evidence'] },
  )

  return (
    <section className="lit-evidence-screen">
      <h1>Evidence</h1>
      {error && <p role="alert">{error}</p>}
      {!data && <p>{loading ? 'Loading…' : 'No evidence yet.'}</p>}
      {data && data.papers.length === 0 && <p>No included papers yet. Screen papers first.</p>}

      {data?.papers.map((paper) => (
        <article key={paper.paperId} className="lit-evidence">
          <h2>
            <Link to={`/literature/paper/${paper.paperId}`}>{paper.title}</Link>
          </h2>
          <table>
            <thead>
              <tr>
                {COLUMNS.map(([column, label]) => (
                  <th key={column}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {COLUMNS.map(([column]) => {
                  const cell = cellFor(paper.cells, column)
                  return (
                    <td key={column}>
                      {cell ? (
                        <>
                          <Link to={`/literature/paper/${paper.paperId}?passage=${cell.passageId}`}>
                            {cell.value}
                          </Link>
                          {!cell.confirmed && (
                            <span className="lit-evidence-suggested">suggested</span>
                          )}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  )
                })}
              </tr>
            </tbody>
          </table>
        </article>
      ))}
    </section>
  )
}
