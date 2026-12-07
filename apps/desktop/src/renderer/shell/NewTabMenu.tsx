import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@libre/ui'
import { Plus } from 'lucide-react'
import { AreaIcon, appScreens, areaLinks } from './screens'

/** The "+" after the tabs: opens any screen in a new tab. */
export function NewTabMenu({ open }: { open: (path: string, newTab: boolean) => void }) {
  const own = ['/projects', '/approvals', '/jobs', '/settings'] as const
  return (
    <DropdownMenu>
      <Tooltip content="New tab">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost-muted" size="icon-xs" aria-label="New tab" className="ml-0.5">
            <Plus />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel>Research</DropdownMenuLabel>
        {areaLinks.map((a) => (
          <DropdownMenuItem key={a.path} onSelect={() => open(a.path, true)}>
            <AreaIcon module={a.module} />
            {a.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {own.map((path) => {
          const { title, Icon } = appScreens[path]
          return (
            <DropdownMenuItem key={path} onSelect={() => open(path, true)}>
              <Icon />
              {title}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
