import { appRoutes, type PassageId } from '@libre/contracts'
import { Link } from 'react-router'
import type { IdeasOverview } from '../types'

/** The passages something cites, each a link that opens the PDF at that passage. */
export function Evidence({
  ids,
  passages,
}: {
  ids: PassageId[]
  passages: IdeasOverview['passages']
}) {
  if (ids.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-1" aria-label="Evidence">
      {ids.map((id) => {
        const p = passages[id]
        return (
          <li key={id}>
            {p ? (
              <Link
                className="rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted"
                to={appRoutes.paper(p.paperId, id)}
                title={p.text}
              >
                {p.cite ? `${p.cite} · ` : ''}
                {p.page === 0 ? 'abstract' : `p. ${p.page}`}
              </Link>
            ) : (
              <span className="text-xs text-muted-foreground">{id}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
