import type { ReactNode } from 'react'
import { cn } from './cn'

export type NavItem = { label: string; path: string }

export interface AppShellProps {
  /** Window controls (sidebar toggle, back, forward). Top of the sidebar, or the strip when it is closed. */
  controls?: ReactNode
  /** The left sidebar's sections. */
  sidebar?: ReactNode
  sidebarOpen?: boolean
  /** The tab strip, at the top of the main column. */
  tabs?: ReactNode
  /** Buttons at the right end of the strip. */
  actions?: ReactNode
  /** The right panel. */
  panel?: ReactNode
  panelOpen?: boolean
  /** The active screen. */
  children: ReactNode
}

/**
 * The window, laid out as Orca's (github.com/stablyai/orca, MIT): a grey frame with the
 * sidebar on it, a strip of tabs along the top, and the screen in a white panel with rounded
 * corners. A right panel can sit beside the screen.
 */
export function AppShell({
  controls,
  sidebar,
  sidebarOpen = true,
  tabs,
  actions,
  panel,
  panelOpen = false,
  children,
}: AppShellProps) {
  return (
    <div className="flex h-screen min-h-0 overflow-hidden bg-shell text-foreground">
      {sidebarOpen && (
        <aside
          className="flex w-60 shrink-0 flex-col overflow-hidden text-sidebar-foreground"
          aria-label="Sidebar"
        >
          {controls && (
            <div className="flex h-11 shrink-0 items-center gap-0.5 px-2">{controls}</div>
          )}
          {sidebar}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 min-w-0 shrink-0 items-center gap-1 pr-2">
          {!sidebarOpen && controls && (
            <div className="flex shrink-0 items-center gap-0.5 pl-2">{controls}</div>
          )}
          <div className={cn('flex min-w-0 flex-1 items-center', sidebarOpen ? 'pl-0' : 'pl-1')}>
            {tabs}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
        </div>
        <div
          className={cn(
            'relative flex min-h-0 flex-1 gap-1.5 pb-1.5 pr-1.5',
            !sidebarOpen && 'pl-1.5',
          )}
        >
          <main className="min-w-0 flex-1 overflow-y-auto rounded-xl border border-border bg-background shadow-xs">
            {children}
          </main>
          {panelOpen && panel && (
            <aside
              // Beside the screen when the window is wide; floating over it when it is narrow.
              className="absolute top-0 right-1.5 bottom-1.5 z-30 flex w-[22rem] max-w-[calc(100%-1.5rem)] shrink-0 animate-lr-fade-in flex-col overflow-hidden rounded-xl border border-border bg-background shadow-floating min-[1180px]:static min-[1180px]:max-w-none min-[1180px]:shadow-xs"
              aria-label="Activity panel"
            >
              {panel}
            </aside>
          )}
        </div>
      </div>
    </div>
  )
}
