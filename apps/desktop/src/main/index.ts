import { existsSync } from 'node:fs'
import path from 'node:path'
import { APP_SETTING_HELP, SECRET_HELP } from '@libre/contracts'
import { createFakeModel, listProviderModels, testProviderKey } from '@libre/core'
import { DOCKER_HELP_URLS } from '@libre/feature-experiments/help'
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  protocol,
  safeStorage,
  session,
  shell,
} from 'electron'
import { checkProjectFolder, projectDirFor } from '../shared/projectFolder'
import type { WorkerInit } from '../shared/protocol'
import { PROVIDER_KEY_PAGES } from '../shared/providerPresets'
import { APP_PAGE, APP_SCHEME, createAppHandler } from './appProtocol'
import { readFlags } from './flags'
import { createIpcRouter, registerIpc } from './ipc'
import { linuxPasswordStore } from './keyring'
import { appName } from './profile'
import { createProgressLog } from './progressLog'
import { createSettingsStore } from './settings'
import { startUpdates } from './updater'
import { createDesktopVault } from './vault'
import { createWorkerHost } from './workerHost'
import { spawnWorker } from './workerProcess'

// Decides the profile folder, so it must come before anything reads `userData`, and before the lock
// that keeps a second copy from starting.
app.setName(appName(app.isPackaged))
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', path.join(app.getPath('appData'), app.getName()))
}

// Must be set before the app is ready, when safeStorage picks its key store. See keyring.ts.
const passwordStore = linuxPasswordStore({
  platform: process.platform,
  env: process.env,
  hasSwitch: app.commandLine.hasSwitch('password-store'),
})
if (passwordStore) app.commandLine.appendSwitch('password-store', passwordStore)

const outDir = path.join(import.meta.dirname, '..')
const flags = readFlags(process.env, app.isPackaged)
const devServer = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const pageUrl = devServer ?? APP_PAGE

// Must be set before the app is ready. `standard` and `secure` make it behave like an https page.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

let window: BrowserWindow | null = null

const withoutHash = (url: string) => url.split('#')[0]?.replace(/\/$/, '')
const isOurPage = (url: string) => withoutHash(url) === withoutHash(pageUrl)

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  return (
    window !== null &&
    event.sender === window.webContents &&
    frame !== null &&
    frame === window.webContents.mainFrame &&
    isOurPage(frame.url)
  )
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'LibreResearcher',
    webPreferences: {
      preload: path.join(outDir, 'preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  window = win
  win.on('closed', () => {
    if (window === win) window = null
  })
  void win.loadURL(pageUrl)
}

/** The only pages a link in the window may open, in the researcher's own browser. */
const helpPages = new Set([
  ...[...Object.values(SECRET_HELP), ...Object.values(APP_SETTING_HELP)].flatMap((h) =>
    h.url ? [h.url] : [],
  ),
  ...DOCKER_HELP_URLS,
  ...PROVIDER_KEY_PAGES,
])

function lockDownPages(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      // Never a window of ours: a known help page opens in the browser, anything else not at all.
      if (helpPages.has(url)) {
        shell
          .openExternal(url)
          .catch((e: Error) => console.error(`Opening ${url} failed: ${e.message}`))
      }
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event) => {
      // Reloading our own page is fine (the dev server does it).
      if (!isOurPage(event.url)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  )
  session.defaultSession.setPermissionCheckHandler(() => false)
}

function showError(message: string): void {
  console.error(message)
  const options = { type: 'error' as const, title: 'LibreResearcher', message }
  void (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))
}

async function main(): Promise<void> {
  await app.whenReady()
  lockDownPages()
  protocol.handle(APP_SCHEME, createAppHandler(path.join(outDir, 'renderer')))

  const userData = app.getPath('userData')
  const settings = createSettingsStore(path.join(userData, 'settings.json'))
  const vault = createDesktopVault({
    file: path.join(userData, 'keys.json'),
    safeStorage,
    platform: process.platform,
  })

  const init: WorkerInit = {
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    packagesDir: path.join(outDir, '../../../packages'),
    fakePorts: flags.fakePorts,
    fakeModels: flags.fakeModels,
    dataDir: path.join(userData, 'data'),
    testModule: flags.testModule
      ? {
          file: path.join(import.meta.dirname, 'testModule.js'),
          migrations: path.join(outDir, '../testing/drizzle'),
        }
      : null,
  }
  const progressLog = createProgressLog()
  const worker = createWorkerHost({
    spawn: () => spawnWorker(path.join(import.meta.dirname, 'worker.js'), init),
    getSettings: settings.get,
    getKey: vault.get,
    onEvent: (channel, payload) => {
      progressLog.record(channel, payload)
      window?.webContents.send(channel, payload)
    },
    checkTarget: checkProjectFolder,
    onError: showError,
  })

  const router = createIpcRouter({
    vault,
    settings,
    worker,
    projectDir: projectDirFor,
    progressLog: progressLog.all,
    async pickDir() {
      const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
      const result = await (window
        ? dialog.showOpenDialog(window, options)
        : dialog.showOpenDialog(options))
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    testKey: (provider, key, modelId) =>
      testProviderKey(
        provider,
        key,
        modelId,
        flags.fakeModels ? { model: createFakeModel() } : undefined,
      ),
    listModels: (provider, key) =>
      flags.fakeModels
        ? Promise.resolve({ ok: true as const, models: ['fake-small', 'fake-large'] })
        : listProviderModels(provider, key),
  })
  registerIpc(ipcMain, router, isTrustedSender)

  let stopped = false
  app.on('before-quit', (event) => {
    if (stopped) return
    // Let the worker close the database first.
    event.preventDefault()
    void worker.stop().finally(() => {
      stopped = true
      app.quit()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('activate', () => {
    if (!window) createWindow()
  })
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })

  if (flags.e2eProjectDir) await openTestProject(flags.e2eProjectDir)
  else await reopenLastProject()
  createWindow()

  // The researcher comes back to the project they left, and its paused jobs continue. A project
  // that moved or no longer opens is skipped: the Assistant then offers the recent list.
  async function reopenLastProject(): Promise<void> {
    const last = settings.recent()[0]
    if (!last || !existsSync(path.join(last.dir, 'project.sqlite'))) return
    try {
      await router.handle('project:open', { dir: last.dir })
    } catch (e) {
      console.warn(`Could not reopen the last project: ${e instanceof Error ? e.message : e}`)
    }
  }

  async function openTestProject(dir: string): Promise<void> {
    if (existsSync(path.join(dir, 'project.sqlite'))) await router.handle('project:open', { dir })
    else {
      const details = { name: 'E2E project', topic: '', venue: '', yearFrom: 2020, yearTo: 2025 }
      await router.handle('project:create', { dir, ...details })
    }
  }

  if (app.isPackaged) {
    const { default: updater } = await import('electron-updater')
    startUpdates({
      updater: updater.autoUpdater,
      askToRestart: async (version) => {
        const options = {
          type: 'info' as const,
          message: `LibreResearcher ${version} is ready to install.`,
          detail:
            'Restart now to use it. Running jobs stop, and continue when you open their project again. If you choose Later, it installs when you quit.',
          buttons: ['Restart now', 'Later'],
          defaultId: 0,
          cancelId: 1,
        }
        const answer = window
          ? await dialog.showMessageBox(window, options)
          : await dialog.showMessageBox(options)
        return answer.response === 0
      },
      log: (message) => console.error(message),
    })
  }
}

// Two copies of the app could open the same project and run its jobs twice.
if (app.requestSingleInstanceLock()) {
  main().catch((e: unknown) => {
    dialog.showErrorBox('LibreResearcher could not start', String(e))
    app.exit(1)
  })
} else app.quit()
