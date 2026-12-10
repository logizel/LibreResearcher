import type { ArgumentMap, DebateArgument } from '@libre/contracts'
import type { IdeasOverview } from '../types'
import { Evidence } from './Evidence'

const ROLE = {
  advocate: { label: 'Advocate', className: 'border-l-success' },
  skeptic: { label: 'Skeptic', className: 'border-l-destructive' },
  novelty: { label: 'Novelty check', className: 'border-l-warning' },
} as const

/**
 * The debate as a map: each argument under the one it answers, so the researcher sees which points
 * stand unanswered. It is not a score.
 */
export function ArgumentMapView({
  map,
  priorWork,
  passages,
}: {
  map: ArgumentMap
  priorWork: string[]
  passages: IdeasOverview['passages']
}) {
  const roots = map.arguments
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => a.attacks === undefined || !map.arguments[a.attacks])

  return (
    <section className="idea-map flex flex-col gap-1" aria-label="Argument map">
      {roots.length === 0 && (
        <p className="text-xs text-muted-foreground">
          The debate produced no arguments for this gap.
        </p>
      )}
      {roots.map(({ a, i }) => (
        <Node key={i} index={i} arg={a} all={map.arguments} passages={passages} depth={0} />
      ))}
      {priorWork.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary>Prior work the novelty check found ({priorWork.length})</summary>
          <ul className="ml-4 list-disc">
            {priorWork.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function Node({
  index,
  arg,
  all,
  passages,
  depth,
}: {
  index: number
  arg: DebateArgument
  all: DebateArgument[]
  passages: IdeasOverview['passages']
  depth: number
}) {
  const replies = all.map((a, i) => ({ a, i })).filter(({ a }) => a.attacks === index)
  const role = ROLE[arg.role]
  return (
    <div style={{ marginLeft: depth * 16 }}>
      <div className={`border-l-2 pl-2 ${role.className}`}>
        <p className="text-xs font-medium text-muted-foreground">
          {role.label}
          {arg.attacks !== undefined && ' (answers the point above)'}
        </p>
        <p className="text-sm">{arg.claim}</p>
        <Evidence ids={arg.supports} passages={passages} />
      </div>
      {depth < 4 &&
        replies.map(({ a, i }) => (
          <Node key={i} index={i} arg={a} all={all} passages={passages} depth={depth + 1} />
        ))}
    </div>
  )
}
