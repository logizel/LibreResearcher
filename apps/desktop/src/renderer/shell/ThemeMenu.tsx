import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  type ThemeChoice,
  Tooltip,
  useTheme,
} from '@libre/ui'
import { Check, Monitor, Moon, Sun } from 'lucide-react'

const choices: { id: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { id: 'system', label: 'System', Icon: Monitor },
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
]

/** Light, dark or the system's choice. */
export function ThemeMenu() {
  const { theme, dark, setTheme } = useTheme()
  const Icon = dark ? Moon : Sun
  return (
    <DropdownMenu>
      <Tooltip content="Theme">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost-muted" size="icon-sm" aria-label="Theme">
            <Icon />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" side="top" className="min-w-36">
        {choices.map(({ id, label, Icon: ChoiceIcon }) => (
          <DropdownMenuItem key={id} onSelect={() => setTheme(id)}>
            <ChoiceIcon />
            {label}
            {theme === id && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
