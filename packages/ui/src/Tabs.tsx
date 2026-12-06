export interface TabsProps {
  items: { id: string; label: string }[]
  activeId: string
  onChange: (id: string) => void
  className?: string
}

/** A tab strip for switching between views. */
export function Tabs({ items, activeId, onChange, className }: TabsProps) {
  return (
    <div
      className={`flex gap-1 border-b border-border ${className ?? ''}`}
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
            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              active
                ? 'border-primary text-primary bg-primary/5'
                : 'border-transparent text-text-muted hover:text-text hover:bg-surface'
            }`}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
