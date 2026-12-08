import type { JobId } from '@libre/contracts'
import { AppShell, Button, LoadingState, TabStrip, Tooltip, TooltipProvider } from '@libre/ui'
import { PanelRight, Search } from 'lucide-react'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router'
import { uiModules } from '../modules.ui'
import { Assistant } from './assistant/Assistant'
import { ScreenBoundary } from './ScreenBoundary'
import { Approvals } from './screens/Approvals'
import { Jobs } from './screens/Jobs'
import { NoProject } from './screens/NoProject'
import { Projects } from './screens/Projects'
import { Settings } from './screens/Settings'
import { Welcome } from './screens/Welcome'
import { setupDone } from './setup'
import { ActivityPanel } from './shell/ActivityPanel'
import { NewTabMenu } from './shell/NewTabMenu'
import { Palette } from './shell/Palette'
import { ShellSidebar } from './shell/ShellSidebar'
import { describePath } from './shell/screens'
import { useStoredFlag } from './shell/usePrefs'
import { mod, useShortcuts } from './shell/useShortcuts'
import { useTabs } from './shell/useTabs'
import { WindowControls } from './shell/WindowControls'
import { useSetupStatus } from './useSetupStatus'
import { useWorkspace } from './useWorkspace'

export function App() {
  const { workspace, reload, loaded } = useWorkspace()
  const setup = useSetupStatus()
  const location = useLocation()
  const navigate = useNavigate()
  const pending = workspace.approvals.filter((a) => a.status === 'pending')
  const needsSetup = setup.status !== null && !setupDone(setup.status)

  const [sidebarOpen, setSidebarOpen] = useStoredFlag('lr-sidebar-open', true)
  const [panelOpen, setPanelOpen] = useStoredFlag('lr-panel-open', false)
  const [selectedJob, setSelectedJob] = useState<JobId | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const tabs = useTabs(workspace.project?.id ?? null)

  // The first screen: the assistant, which also guides the first run. Once setup is done, the
  // tab that was active when the project was last open.
  useEffect(() => {
    if (location.pathname !== '/' || !setup.loaded || !loaded || !tabs.ready) return
    const saved = tabs.savedPath
    const target = !needsSetup && saved && !saved.startsWith('/welcome') ? saved : '/assistant'
    navigate(target, { replace: true })
  }, [location.pathname, setup.loaded, loaded, tabs.ready, tabs.savedPath, needsSetup, navigate])

  const openScreen = useCallback((path: string) => tabs.open(path), [tabs.open])

  const showJob = (id: JobId) => {
    setSelectedJob(id)
    setPanelOpen(true)
  }

  useShortcuts({
    toggleSidebar: () => setSidebarOpen(!sidebarOpen),
    togglePanel: () => setPanelOpen(!panelOpen),
    openPalette: () => setPaletteOpen(true),
    stepTab: tabs.step,
    goToTab: (i) => {
      const tab = tabs.tabs[i]
      if (tab) tabs.select(tab.id)
    },
  })

  return (
    <TooltipProvider>
      <AppShell
        sidebarOpen={sidebarOpen}
        controls={<WindowControls toggleSidebar={() => setSidebarOpen(!sidebarOpen)} />}
        sidebar={
          <ShellSidebar
            project={workspace.project}
            jobs={workspace.jobs}
            pending={pending}
            progress={workspace.progress}
            needsSetup={needsSetup}
            selectedJob={panelOpen ? selectedJob : null}
            open={(path) => tabs.open(path)}
            showJob={showJob}
            onProjectOpened={reload}
          />
        }
        tabs={
          <TabStrip
            tabs={tabs.tabs.map((t) => ({ id: t.id, ...describePath(t.path) }))}
            activeId={tabs.activeId}
            onSelect={tabs.select}
            onClose={tabs.close}
            end={<NewTabMenu open={tabs.open} />}
          />
        }
        actions={
          <>
            <Tooltip content="Search screens and commands" shortcut={`${mod}K`}>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label="Search screens and commands"
                onClick={() => setPaletteOpen(true)}
              >
                <Search />
              </Button>
            </Tooltip>
            <Tooltip content={panelOpen ? 'Hide activity' : 'Show activity'} shortcut={`${mod}J`}>
              <Button
                variant="ghost-muted"
                size={pending.length > 0 ? 'sm' : 'icon-sm'}
                aria-label="Toggle activity panel"
                aria-pressed={panelOpen}
                onClick={() => setPanelOpen(!panelOpen)}
                className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
              >
                <PanelRight />
                {pending.length > 0 && (
                  <span className="rounded-full bg-warning/15 px-1.5 text-2xs font-semibold tabular-nums text-warning-text">
                    {pending.length}
                  </span>
                )}
              </Button>
            </Tooltip>
          </>
        }
        panelOpen={panelOpen}
        panel={
          <ActivityPanel
            jobs={workspace.jobs}
            pending={pending}
            progress={workspace.progress}
            selectedJob={selectedJob}
            selectJob={setSelectedJob}
            close={() => setPanelOpen(false)}
            openScreen={(path) => tabs.open(path)}
          />
        }
      >
        <div className="mx-auto w-full max-w-5xl px-6 py-6 xl:px-10 xl:py-8">
          <Routes>
            <Route path="/" element={null} />
            <Route
              path="/assistant"
              element={
                <Assistant
                  workspace={workspace}
                  setup={setup.status}
                  open={(path) => tabs.open(path)}
                  onChanged={async () => {
                    await Promise.all([setup.refresh(), reload()])
                  }}
                />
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
            <Route
              path="/approvals"
              element={
                <Approvals pending={pending} jobs={workspace.jobs} open={(p) => tabs.open(p)} />
              }
            />
            <Route path="/settings" element={<Settings />} />
            {uiModules.flatMap((m) =>
              m.routes.map(({ path, Component }) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    loaded && !workspace.project ? (
                      <NoProject
                        path={location.pathname}
                        module={m.id}
                        onOpened={reload}
                        openScreen={openScreen}
                      />
                    ) : (
                      <ScreenBoundary key={path}>
                        {/* An area may load a heavy screen only when it is opened, with React.lazy. */}
                        <Suspense fallback={<LoadingState label="Opening" timer={false} />}>
                          <Component />
                        </Suspense>
                      </ScreenBoundary>
                    )
                  }
                />
              )),
            )}
          </Routes>
        </div>
      </AppShell>
      <Palette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        openScreen={openScreen}
        hasProject={workspace.project !== null}
        onProjectOpened={reload}
      />
    </TooltipProvider>
  )
}
