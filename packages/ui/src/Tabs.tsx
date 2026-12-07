import { cn } from './cn'

export interface TabsProps {
  items: { id: string; label: string }[]
  activeId: string
  onChange: (id: string) => void
  className?: string
}

/** A segmented control for switching between views of one screen, as in Orca's settings. */
export function Tabs({ items, activeId, onChange, className }: TabsProps) {
  return (
    <div
      className={cn(
        'inline-flex h-8 w-fit items-center gap-0.5 rounded-lg bg-muted p-[3px] text-muted-foreground',
        className,
      )}
      role="tablist"
      aria-label="Tabs"
    >
      {items.map((item) => {
        const active = item.id === activeId
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex h-full items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-medium transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              active
                ? 'bg-background text-foreground shadow-xs dark:bg-input/30'
                : 'hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
