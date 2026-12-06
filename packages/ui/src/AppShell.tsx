import type { ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router'

export type NavItem = { label: string; path: string }

/** Sidebar Nav — collapsible workspace navigation with gliding hover states.
 * Beautiful UI pattern: vertical nav with active state indicator, hover glow,
 * and compact item sizing. */
export function AppShell({ nav, children }: { nav: NavItem[]; children: ReactNode }) {
  const location = useLocation()
  return (
    <div className="flex h-screen overflow-hidden bg-surface">
      <nav
        className="lr-sidebar hidden md:flex w-64 border-r border-border flex-shrink-0"
        aria-label="Main"
      >
        <div className="flex flex-col gap-1 p-3">
          {nav.map((item) => {
            const active =
              location.pathname === item.path || location.pathname.startsWith(`${item.path}/`)
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) => {
                  const a = isActive || active
                  return `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ${
                    a
                      ? 'bg-primary/10 border-r-2 border-primary text-primary shadow-sm'
                      : 'text-text-muted hover:text-text hover:bg-surface/50'
                  }`
                }}
              >
                {item.label}
              </NavLink>
            )
          })}
        </div>
      </nav>
      <main className="flex-1 overflow-y-auto bg-bg">
        <div className="max-w-5xl mx-auto p-6">{children}</div>
      </main>
    </div>
  )
}
