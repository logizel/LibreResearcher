import { ChevronRight } from 'lucide-react'
import { type MouseEvent, type ReactNode, useState } from 'react'
import { NavLink } from 'react-router'
import { cn } from './cn'

// The sidebar's parts, styled after Orca's worktree sidebar (MIT, see THIRD_PARTY_NOTICES.md).

const rowClass =
  'group flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] text-sidebar-foreground/85 outline-none transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring [&_svg]:size-4 [&_svg]:shrink-0'
const activeRowClass = 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'

/** A scrolling column of sections. */
export function SidebarBody({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-2">{children}</div>
  )
}

/** The row of buttons pinned to the bottom of the sidebar. */
export function SidebarFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 border-t border-sidebar-border px-2 py-1.5">
      {children}
    </div>
  )
}

/** A titled group of rows. Click the title to fold it. */
export function SidebarSection({
  title,
  action,
  children,
}: {
  title: string
  /** A small button at the right end of the title, such as "+". */
  action?: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(true)
  return (
    <section className="flex flex-col gap-px" aria-label={title}>
      <div className="group/section flex h-7 items-center gap-1 pl-2 pr-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1 rounded text-xs font-medium text-sidebar-muted outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          {title}
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3 opacity-0 transition-[transform,opacity] group-hover/section:opacity-100',
              open && 'rotate-90',
            )}
          />
        </button>
        {action}
      </div>
      {open && children}
    </section>
  )
}

export interface SidebarLinkProps {
  to: string
  icon?: ReactNode
  label: ReactNode
  /** Shown at the right end: a count, a dot or a key hint. */
  trailing?: ReactNode
  /** Marks the row as active whatever the address. */
  active?: boolean
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void
}

/** A row that opens a screen. */
export function SidebarLink({ to, icon, label, trailing, active, onClick }: SidebarLinkProps) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) => cn(rowClass, (active ?? isActive) && activeRowClass)}
      aria-current={active === undefined ? undefined : active ? 'page' : undefined}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </NavLink>
  )
}

/** A row that does something in place, such as showing an agent in the panel. */
export function SidebarButton({
  icon,
  label,
  detail,
  trailing,
  active,
  onClick,
}: {
  icon?: ReactNode
  label: ReactNode
  /** A second, muted line. */
  detail?: ReactNode
  trailing?: ReactNode
  active?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(rowClass, detail && 'h-auto py-1.5', active && activeRowClass)}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{label}</span>
        {detail && <span className="truncate text-2xs text-sidebar-muted">{detail}</span>}
      </span>
      {trailing}
    </button>
  )
}

/** A small count at the end of a row, such as the number of approvals waiting. */
export function SidebarCount({
  children,
  tone = 'muted',
}: {
  children: ReactNode
  tone?: 'muted' | 'attention'
}) {
  return (
    <span
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-2xs font-medium tabular-nums',
        tone === 'attention'
          ? 'bg-warning/15 text-warning-text'
          : 'bg-sidebar-foreground/10 text-sidebar-muted',
      )}
    >
      {children}
    </span>
  )
}
