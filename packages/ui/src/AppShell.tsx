import type { ReactNode } from 'react'
import { NavLink } from 'react-router'

export type NavItem = { label: string; path: string }

/** Side navigation plus the current screen. Must be rendered inside a react-router router. */
export function AppShell({ nav, children }: { nav: NavItem[]; children: ReactNode }) {
  return (
    <div className="lr-shell">
      <nav className="lr-shell__nav" aria-label="Main">
        {nav.map((item) => (
          <NavLink key={item.path} to={item.path}>
            {item.label}
          </NavLink>
        ))}
      </nav>
      <main className="lr-shell__main">{children}</main>
    </div>
  )
}
