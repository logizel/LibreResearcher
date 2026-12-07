import { NavLink, useInRouterContext } from 'react-router'

const TABS = [
  { to: '/writing', label: 'Editor' },
  { to: '/writing/reviews', label: 'Reviews' },
  { to: '/writing/submission', label: 'Submission' },
]

/** Links between the writing area's screens. Hidden outside a router, as in unit tests. */
export function WritingTabs() {
  if (!useInRouterContext()) return null
  return (
    <nav className="wr-tabs" aria-label="Writing">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to} end>
          {t.label}
        </NavLink>
      ))}
    </nav>
  )
}
