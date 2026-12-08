import type { RecentProject } from '@libre/contracts'
import { CommandPalette, type PaletteItem, setTheme } from '@libre/ui'
import { FolderOpen, Monitor, Moon, Play, Sun } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { COMMANDS } from '../assistant/logic'
import { AreaIcon, appScreens, areaLinks } from './screens'

/** The event the Assistant listens to, to run one of its `/` commands. */
export const RUN_COMMAND_EVENT = 'lr:run-command'

/**
 * Ctrl/Cmd+K: every screen, the Assistant's commands, recent projects and the theme in one search.
 * A command opens the Assistant and runs there, so it shows up in the conversation.
 */
export function Palette({
  open,
  onOpenChange,
  openScreen,
  hasProject,
  onProjectOpened,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  openScreen: (path: string) => void
  hasProject: boolean
  onProjectOpened: () => Promise<void> | void
}) {
  const [recent, setRecent] = useState<RecentProject[]>([])

  useEffect(() => {
    if (!open) return
    void window.libre
      .invoke('project:recent')
      .then(setRecent)
      .catch(() => setRecent([]))
  }, [open])

  const items = useMemo<PaletteItem[]>(() => {
    const screens: PaletteItem[] = [
      ...Object.entries(appScreens)
        .filter(([path]) => path !== '/welcome')
        .map(([path, s]) => ({
          id: `screen:${path}`,
          label: s.title,
          group: 'Screens',
          icon: <s.Icon />,
          keywords: path === '/approvals' ? 'approvals waiting' : path.slice(1),
          onSelect: () => openScreen(path),
        })),
      ...areaLinks.map((l) => ({
        id: `screen:${l.path}`,
        label: l.label,
        group: 'Screens',
        icon: <AreaIcon module={l.module} path={l.path} />,
        keywords: l.module,
        onSelect: () => openScreen(l.path),
      })),
      ...COMMANDS.flatMap((c): PaletteItem[] =>
        c.action.kind === 'open'
          ? [
              {
                id: `screen:${c.action.path}:${c.id}`,
                label: c.label,
                group: 'Screens',
                hint: `/${c.id}`,
                keywords: c.description,
                icon: <AreaIcon module={c.action.path.split('/')[1] ?? ''} />,
                onSelect: () => openScreen((c.action as { path: string }).path),
              },
            ]
          : [],
      ),
    ]
    // One entry per screen: commands like /papers repeat an area's own link.
    const seen = new Set<string>()
    const uniqueScreens = screens.filter((s) => {
      const path = s.id.split(':')[1] ?? s.id
      if (seen.has(path)) return false
      seen.add(path)
      return true
    })
    const commands: PaletteItem[] = hasProject
      ? COMMANDS.filter((c) => c.action.kind === 'job').map((c) => ({
          id: `command:${c.id}`,
          label: c.label,
          group: 'Agents',
          hint: `/${c.id}`,
          keywords: c.description,
          icon: <Play />,
          onSelect: () => {
            openScreen('/assistant')
            // The Assistant may mount only now, so the event waits a frame.
            setTimeout(
              () => window.dispatchEvent(new CustomEvent(RUN_COMMAND_EVENT, { detail: c.id })),
              50,
            )
          },
        }))
      : []
    const projects: PaletteItem[] = recent.slice(0, 8).map((p) => ({
      id: `project:${p.dir}`,
      label: p.name,
      group: 'Projects',
      hint: p.dir.length > 32 ? `…${p.dir.slice(-31)}` : p.dir,
      icon: <FolderOpen />,
      onSelect: () =>
        void window.libre
          .invoke('project:open', { dir: p.dir })
          .then(() => onProjectOpened())
          .then(() => openScreen('/assistant'))
          .catch(() => openScreen('/projects')),
    }))
    const theme: PaletteItem[] = [
      { id: 'theme:light', label: 'Light theme', icon: <Sun />, choice: 'light' as const },
      { id: 'theme:dark', label: 'Dark theme', icon: <Moon />, choice: 'dark' as const },
      {
        id: 'theme:system',
        label: 'Theme like the system',
        icon: <Monitor />,
        choice: 'system' as const,
      },
    ].map(({ choice, ...t }) => ({
      ...t,
      group: 'Appearance',
      keywords: 'theme appearance mode',
      onSelect: () => setTheme(choice),
    }))
    return [...commands, ...uniqueScreens, ...projects, ...theme]
  }, [recent, hasProject, openScreen, onProjectOpened])

  return <CommandPalette open={open} onOpenChange={onOpenChange} items={items} />
}
