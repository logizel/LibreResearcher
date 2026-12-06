import type { ReactNode } from 'react'
import { NavLink } from 'react-router'

export type NavItem = { label: string; path: string }

/** Side navigation plus the current screen. Must be rendered inside a react-router router. */
export function AppShell({ nav, children }: { nav: NavItem[]; children: ReactNode }) {
  return (
    <div className="flex h-screen overflow-hidden">
      <nav className="lr-sidebar hidden md:flex" aria-label="Main">
        <div className="flex flex-col gap-1 p-4">
          {nav.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-primary/10 border-r-2 border-primary text-primary'
                    : 'text-text-muted hover:text-text hover:bg-surface'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <main className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto">{children}</div>
      </main>
    </div>
  )
}
