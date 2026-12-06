import { AppShell } from '@libre/ui'
import { Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { uiModules } from '../modules.ui'
import { ScreenBoundary } from './ScreenBoundary'
import { Approvals } from './screens/Approvals'
import { Jobs } from './screens/Jobs'
import { Projects } from './screens/Projects'
import { Settings } from './screens/Settings'
import { Welcome } from './screens/Welcome'
import { setupDone } from './setup'
import { useSetupStatus } from './useSetupStatus'
import { useWorkspace } from './useWorkspace'

export function App() {
  const { workspace, reload } = useWorkspace()
  const setup = useSetupStatus()
  const pending = workspace.approvals.filter((a) => a.status === 'pending')
  const needsSetup = setup.status !== null && !setupDone(setup.status)

  const nav = [
    ...(needsSetup ? [{ label: 'Get started', path: '/welcome' }] : []),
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
        {/* The first screen: the guided first run until it is done, then Projects. */}
        <Route
          path="/"
          element={
            setup.loaded ? <Navigate to={needsSetup ? '/welcome' : '/projects'} replace /> : null
          }
        />
        <Route
          path="/welcome"
          element={
            <Welcome
              status={setup.status}
              error={setup.error}
              onChanged={async () => {
                await Promise.all([setup.refresh(), reload()])
              }}
            />
          }
        />
        <Route
          path="/projects"
          element={
            <Projects
              project={workspace.project}
              closedReason={workspace.closedReason}
              onOpened={reload}
            />
          }
        />
        <Route path="/jobs" element={<Jobs workspace={workspace} />} />
        <Route path="/approvals" element={<Approvals pending={pending} />} />
        <Route path="/settings" element={<Settings />} />
        {uiModules.flatMap((m) =>
          m.routes.map(({ path, Component }) => (
            <Route
              key={path}
              path={path}
              element={
                <ScreenBoundary key={path}>
                  {/* An area may load a heavy screen only when it is opened, with React.lazy. */}
                  <Suspense fallback={<p>Loading…</p>}>
                    <Component />
                  </Suspense>
                </ScreenBoundary>
              }
            />
          )),
        )}
      </Routes>
    </AppShell>
  )
}
