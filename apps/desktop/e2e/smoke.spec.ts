import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test'

const desktopDir = path.join(import.meta.dirname, '..')
let tmp: string
let app: ElectronApplication
let page: Page
let projectDir: string

/** The app gets its own profile, so it never touches real settings, keys or the system keyring. */
async function launch(): Promise<void> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  // The test runner may itself be Electron-as-Node; the app must start as a real Electron app.
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({
    args: [
      'out/main/index.js',
      `--user-data-dir=${path.join(tmp, 'profile')}`,
      '--password-store=basic',
    ],
    cwd: desktopDir,
    env: { ...env, LR_FAKE_PORTS: '1', LR_FAKE_MODELS: '1', LR_E2E_PROJECT_DIR: projectDir },
  })
  page = await app.firstWindow()
}

const nav = (name: string | RegExp) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name })

test.beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'libre e2e ü-'))
  projectDir = path.join(tmp, 'project')
  await launch()
})

test.afterEach(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('demo job runs through approval and audit', async () => {
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text())
  })

  await expect(page).toHaveTitle(/LibreResearcher/)
  for (const label of ['Literature', 'Ideas', 'Writing', 'Experiments']) {
    await expect(nav(label)).toBeVisible()
  }

  await nav('Jobs').click()
  await page.getByRole('button', { name: 'Run demo: Literature' }).click()
  await nav(/^Approvals/).click()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page.getByText('Nothing is waiting for you.')).toBeVisible()

  await nav('Jobs').click()
  const job = page.getByRole('article', { name: 'literature.demo' })
  await expect(job.getByText('succeeded')).toBeVisible()
  await expect(job.getByText('starting').first()).toBeVisible()
  await expect(page.getByRole('cell', { name: 'demo.done' })).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('the page is locked down', async () => {
  await expect(nav('Jobs')).toBeVisible()
  const probe = await page.evaluate(async () => {
    const w = window as unknown as {
      require?: unknown
      process?: unknown
      libre: {
        invoke(k: string, arg?: unknown): Promise<unknown>
        on(k: string, cb: () => void): void
      }
    }
    const message = (p: Promise<unknown>) => p.then(String, (e: Error) => e.message)
    let badEvent = ''
    try {
      w.libre.on('keys:leak', () => {})
    } catch (e) {
      badEvent = (e as Error).message
    }
    const blocked = new Promise<string>((resolve) => {
      document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective))
      setTimeout(() => resolve('nothing was blocked'), 2000)
    })
    const script = document.createElement('script')
    script.textContent = 'window.inlineScriptRan = true'
    document.body.append(script)
    return {
      node: [typeof w.require, typeof w.process],
      api: Object.keys(w.libre).sort(),
      badChannel: await message(w.libre.invoke('keys:get', 'oa')),
      badRequest: await message(w.libre.invoke('project:open', { dir: 1 })),
      badEvent,
      inlineScript: [await blocked, 'inlineScriptRan' in window],
      popup: window.open('https://example.com') === null,
    }
  })
  expect(probe).toMatchObject({
    node: ['undefined', 'undefined'],
    api: ['invoke', 'on'],
    badChannel: expect.stringMatching(/unknown channel/i),
    badRequest: expect.stringMatching(/project:open/),
    badEvent: expect.stringMatching(/unknown/i),
    inlineScript: ['script-src-elem', false],
    popup: true,
  })
  // Asked from main: Playwright's page would wait for the cancelled page load to finish.
  const after = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents
    if (!contents) throw new Error('no window')
    const prevented = new Promise<boolean>((resolve) => {
      contents.on('will-navigate', (e) => setImmediate(() => resolve(e.defaultPrevented)))
      setTimeout(() => resolve(false), 5000)
    })
    await contents.executeJavaScript("location.href = 'https://example.com/'; undefined")
    const wasPrevented = await prevented
    await new Promise((resolve) => setTimeout(resolve, 500))
    return { wasPrevented, url: contents.getURL() }
  })
  expect(after.wasPrevented).toBe(true)
  expect(after.url).toMatch(/^file:.*index\.html/)
})

test('a weakly stored key needs a confirmation, and never reaches files or the page', async () => {
  const KEY = 'sk-e2e-secret-4242'
  await nav('Settings').click()
  await expect(
    page.getByText('Prompts, including unpublished ideas, go to the provider you choose.'),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Add provider' }).click()
  await page.getByLabel('Provider name').fill('my-openai')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect(page.getByText('Settings saved.')).toBeVisible()

  const row = page.getByRole('group', { name: 'Key for my-openai' })
  await row.getByLabel('API key').fill(KEY)
  await row.getByRole('button', { name: 'Save key' }).click()
  await expect(row.getByText(/without real encryption/)).toBeVisible()
  expect(fs.existsSync(path.join(tmp, 'profile', 'keys.json'))).toBe(false)

  await row.getByRole('button', { name: 'Store it anyway' }).click()
  await expect(row.getByText('Key stored')).toBeVisible()
  await expect(row.getByLabel('API key')).toHaveValue('')
  await row.getByLabel('Model to test with').fill('any')
  await row.getByRole('button', { name: 'Test' }).click()
  await expect(row.getByText('The key works.')).toBeVisible()

  expect(await page.content()).not.toContain(KEY)
  for (const file of ['keys.json', 'settings.json']) {
    expect(fs.readFileSync(path.join(tmp, 'profile', file), 'utf8')).not.toContain(KEY)
  }

  // A fresh start can still read the key the researcher agreed to store.
  await app.close()
  await launch()
  await nav('Settings').click()
  const again = page.getByRole('group', { name: 'Key for my-openai' })
  await expect(again.getByText('Key stored')).toBeVisible()
  await again.getByLabel('Model to test with').fill('any')
  await again.getByRole('button', { name: 'Test' }).click()
  await expect(again.getByText('The key works.')).toBeVisible()
})

test('the worker restarts once after a crash, then reports the error', async () => {
  const workerPid = () =>
    app.evaluate(
      ({ app }) => app.getAppMetrics().find((m) => m.name === 'LibreResearcher worker')?.pid,
    )
  const killWorker = async () => {
    const pid = await workerPid()
    if (pid === undefined) throw new Error('worker not found')
    process.kill(pid, 'SIGKILL')
    return pid
  }
  await app.evaluate(({ dialog }) => {
    const shown: string[] = []
    Object.assign(globalThis, { shown })
    dialog.showMessageBox = ((...args: unknown[]) => {
      shown.push(String((args.at(-1) as { message: string }).message))
      return Promise.resolve({ response: 0, checkboxChecked: false })
    }) as typeof dialog.showMessageBox
  })

  await nav('Jobs').click()
  await page.getByRole('button', { name: 'Run demo: Ideas' }).click()
  const job = page.getByRole('article', { name: 'ideas.demo' })
  await expect(job.getByText('waiting_approval')).toBeVisible()
  const firstPid = await killWorker()
  await expect
    .poll(async () => {
      const pid = await workerPid()
      return pid !== undefined && pid !== firstPid
    })
    .toBe(true)

  await page.getByRole('button', { name: 'Run demo: Writing' }).click()
  await expect(
    page.getByRole('article', { name: 'writing.demo' }).getByText('waiting_approval'),
  ).toBeVisible()
  await nav(/^Approvals/).click()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(2)

  await killWorker()
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown))
    .toEqual([expect.stringMatching(/stopped twice/)])
  expect(await workerPid()).toBeUndefined()
})
