import type { ModuleId } from '@libre/contracts'
import {
  Activity,
  BookOpen,
  Circle,
  FileCheck2,
  FlaskConical,
  FolderOpen,
  Inbox,
  Lightbulb,
  MessageSquare,
  MessagesSquare,
  PenLine,
  Settings,
  Sparkles,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { uiModules } from '../../modules.ui'
import { jobLabel } from '../assistant/logic'

/** One area's screen in the sidebar. */
export interface AreaLink {
  module: ModuleId
  label: string
  path: string
}

const areaIcons: Partial<Record<string, typeof BookOpen>> = {
  literature: BookOpen,
  ideas: Lightbulb,
  writing: PenLine,
  experiments: FlaskConical,
}

/** Screens that are not an area's home get their own icon, so two links never look alike. */
const pathIcons: Partial<Record<string, typeof BookOpen>> = {
  '/literature/chat': MessagesSquare,
  '/writing/submission': FileCheck2,
}

export function AreaIcon({
  module,
  path,
  className,
}: {
  module: string
  path?: string
  className?: string
}) {
  const Icon = (path ? pathIcons[path] : undefined) ?? areaIcons[module] ?? Circle
  return <Icon aria-hidden className={className} />
}

/** Every area's navigation entries, in the order of `uiModules`. */
export const areaLinks: AreaLink[] = uiModules.flatMap((m) =>
  m.nav.map((n) => ({ module: m.id, label: n.label, path: n.path })),
)

/** The app's own screens. The Inbox is the Approvals screen and Activity the Jobs screen. */
export const appScreens = {
  '/assistant': { title: 'Assistant', Icon: MessageSquare },
  '/welcome': { title: 'Get started', Icon: Sparkles },
  '/projects': { title: 'Projects', Icon: FolderOpen },
  '/approvals': { title: 'Inbox', Icon: Inbox },
  '/jobs': { title: 'Activity', Icon: Activity },
  '/settings': { title: 'Settings', Icon: Settings },
} as const

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** A tab's title and icon, worked out from its address. */
export function describePath(path: string): { title: string; icon: ReactNode } {
  const pathname = path.split('?')[0] ?? path
  const own = appScreens[pathname as keyof typeof appScreens]
  if (own) return { title: own.title, icon: <own.Icon aria-hidden /> }
  // The area link with the longest matching start, so "/literature/papers" finds "/literature".
  const area = [...areaLinks]
    .sort((a, b) => b.path.length - a.path.length)
    .find((a) => pathname === a.path || pathname.startsWith(`${a.path}/`))
  if (!area) return { title: pathname, icon: <Circle aria-hidden /> }
  const rest = pathname.slice(area.path.length).split('/').filter(Boolean)
  // "/literature/papers" is "Papers"; "/literature/paper/12" is "Paper".
  const title = rest[0] ? capital(decodeURIComponent(rest[0]).replace(/[-_]/g, ' ')) : area.label
  return { title, icon: <AreaIcon module={area.module} path={area.path} /> }
}

/** A job's name for people: "literature.process" is "Reading the PDFs". */
export function jobTitle(type: string): string {
  return jobLabel(type)
}

/** The label of a job's area, such as "Literature". */
export function areaLabel(module: string): string {
  return areaLinks.find((a) => a.module === module)?.label ?? capital(module)
}
