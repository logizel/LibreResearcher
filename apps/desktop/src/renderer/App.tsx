import { AppShell } from '@libre/ui'
import { Navigate, Route, Routes } from 'react-router'
import { uiModules } from '../modules.ui'
import { Approvals } from './screens/Approvals'
import { Jobs } from './screens/Jobs'
import { Projects } from './screens/Projects'
import { Settings } from './screens/Settings'
import { useWorkspace } from './useWorkspace'

export function App() {
  const { workspace, reload } = useWorkspace()
  const pending = workspace.approvals.filter((a) => a.status === 'pending')

  const nav = [
    { label: 'Projects', path: '/projects' },
    { label: 'Jobs', path: '/jobs' },
    {
      label: pending.length > 0 ? `Approvals (${pending.length})` : 'Approvals',
      path: '/approvals',
    },
    { label: 'Settings', path: '/settings' },
    ...uiModules.flatMap((m) => m.nav),
  ]

  return (
    <AppShell nav={nav}>
      <Routes>
        <Route path="/" element={<Navigate to="/projects" replace />} />
        <Route
          path="/projects"
          element={<Projects project={workspace.project} onOpened={reload} />}
        />
        <Route path="/jobs" element={<Jobs workspace={workspace} />} />
        <Route path="/approvals" element={<Approvals pending={pending} />} />
        <Route path="/settings" element={<Settings />} />
        {uiModules.flatMap((m) =>
          m.routes.map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          )),
        )}
      </Routes>
    </AppShell>
  )
}
