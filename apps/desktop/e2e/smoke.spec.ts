import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test'

const desktopDir = path.join(import.meta.dirname, '..')
let tmp: string
let app: ElectronApplication
let page: Page
let projectDir: string

/** The app gets its own profile, so it never touches real settings, keys or the system keyring. */
async function launch(opts: { fakePorts: boolean } = { fakePorts: true }): Promise<void> {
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
    env: {
      ...env,
      LR_FAKE_PORTS: opts.fakePorts ? '1' : '',
      LR_FAKE_MODELS: '1',
      // Jobs and queries of the app's own test module, so this file needs no area's code.
      LR_TEST_MODULE: '1',
      LR_E2E_PROJECT_DIR: projectDir,
    },
  })
  page = await app.firstWindow()
}

/** A navigation link, found by its address: labels and other areas' links can change freely. */
const nav = (address: '/projects' | '/jobs' | '/approvals' | '/settings') =>
  page.locator(`nav[aria-label="Main"] a[href="#${address}"]`)

/** A request to the app, sent by the page as a screen would. An error comes back as its message. */
const invoke = (channel: string, arg?: unknown) =>
  page.evaluate(
    ([channel, arg]) =>
      (window.libre.invoke as (c: string, a?: unknown) => Promise<unknown>)(
        channel as string,
        arg,
      ).catch((e: Error) => e.message),
    [channel, arg],
  )
const feature = (name: string, input?: unknown) =>
  invoke('feature:call', { module: 'test', name, input })
const startJob = (type: string, input: unknown) =>
  invoke('jobs:enqueue', { module: 'test', type, input })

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
  await nav('/jobs').click()
  await startJob('test.demo', { label: 'demo' })
  // While it waits, the job shows what it works on now.
  const now = page.getByRole('article', { name: 'test.demo' }).getByRole('status', {
    name: 'Progress now',
  })
  await expect(now.getByText('arXiv')).toBeVisible()
  await expect(now.getByText('1 of 2')).toBeVisible()
  await nav('/approvals').click()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page.getByText('Nothing is waiting for you.')).toBeVisible()

  await nav('/jobs').click()
  const job = page.getByRole('article', { name: 'test.demo' })
  await expect(job.getByText('Done', { exact: true })).toBeVisible()
  await expect(job.getByText('starting').first()).toBeVisible()
  await expect(page.getByRole('cell', { name: 'demo.done' })).toBeVisible()
  expect(await feature('items.list')).toMatchObject([{ label: 'demo' }])
  expect(pageErrors).toEqual([])
})

test('every screen in the navigation opens without an error', async () => {
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  // Whatever the areas list in `uiModules` is in the navigation, so nothing here names a label.
  const links = page.locator('nav[aria-label="Main"] a')
  await expect(nav('/jobs')).toBeVisible()
  const count = await links.count()
  expect(count).toBeGreaterThan(4)
  for (let i = 0; i < count; i++) {
    await links.nth(i).click()
    await expect(links.nth(i)).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('main')).not.toBeEmpty()
    await expect(page.locator('[data-lr-loading]')).toHaveCount(0)
    await expect(page.getByText('This screen failed')).toHaveCount(0)
  }
  expect(pageErrors).toEqual([])
})

test('feature calls: data, binary data, files, errors and change events', async () => {
  await expect(nav('/jobs')).toBeVisible()
  const result = await page.evaluate(async () => {
    const changes: unknown[] = []
    window.libre.on('data:changed', (change) => changes.push(change))
    const call = (name: string, input?: unknown) =>
      window.libre
        .invoke('feature:call', { module: 'test', name, input })
        .catch((e: Error) => e.message)
    await call('items.add', { label: 'from the page' })
    const reply = (await call('bytes.echo', new Uint8Array([0, 255, 7]))) as { bytes: Uint8Array }
    await new Promise((resolve) => setTimeout(resolve, 200))
    return {
      changes,
      items: await call('items.list'),
      isBytes: reply.bytes instanceof Uint8Array,
      bytes: [...reply.bytes],
      memory: reply.bytes.buffer.byteLength,
      outside: await call('file.read', '../../../etc/hostname'),
      unknown: await call('nope'),
      notData: await call('function'),
    }
  })
  expect(result).toMatchObject({
    changes: [{ module: 'test', topic: 'items' }],
    items: [{ label: 'from the page' }],
    isBytes: true,
    bytes: [0, 255, 7],
    memory: 3,
    outside: expect.stringMatching(/inside the project folder/),
    unknown: '"test" has no query "nope"',
    notData: expect.stringMatching(/could not be cloned/),
  })
})

test('without fake ports, the areas’ own ports are used', async () => {
  await app.close()
  await launch({ fakePorts: false })
  await expect(nav('/jobs')).toBeVisible()
  await startJob('test.parent', null)
  await nav('/jobs').click()
  await expect(
    page.getByRole('article', { name: 'test.parent' }).getByText('Done', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('article', { name: 'test.demo' }).getByText('Waiting for you'),
  ).toBeVisible()
  expect(await feature('items.list')).toEqual([])
})

test('the page is locked down', async () => {
  await expect(nav('/jobs')).toBeVisible()
  // This test failed once with Playwright's "Execution context was destroyed", which also stands
  // for errors it does not know. Navigations are recorded so a failure says what really happened.
  const navigations: string[] = []
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url())
  })
  const explain = (step: string) => (e: Error) => {
    throw new Error(
      `${step} failed at ${page.url()} (navigations: ${JSON.stringify(navigations)}): ${e.message}`,
    )
  }
  const probe = await page
    .evaluate(async () => {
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
    .catch(explain('The page probe'))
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
  // Errors are returned, not thrown, so Playwright cannot replace them with a message of its own.
  const after = await app
    .evaluate(async ({ BrowserWindow }) => {
      try {
        const contents = BrowserWindow.getAllWindows()[0]?.webContents
        if (!contents) throw new Error('no window')
        const prevented = new Promise<boolean>((resolve) => {
          contents.on('will-navigate', (e) => setImmediate(() => resolve(e.defaultPrevented)))
          setTimeout(() => resolve(false), 5000)
        })
        // The script may report an error when the page starts to leave; what counts is below.
        const script = await contents
          .executeJavaScript("location.href = 'https://example.com/'; undefined")
          .then(
            () => 'ran',
            (e: Error) => `failed: ${e.message}`,
          )
        const wasPrevented = await prevented
        await new Promise((resolve) => setTimeout(resolve, 500))
        return { wasPrevented, url: contents.getURL(), script }
      } catch (e) {
        return { error: e instanceof Error ? `${e.message}\n${e.stack}` : String(e) }
      }
    })
    .catch(explain('Navigating away from main'))
  if ('error' in after) throw new Error(`Navigating away from main failed: ${after.error}`)
  if (after.script !== 'ran')
    test.info().annotations.push({ type: 'script', description: after.script })
  expect(after.wasPrevented, `script ${after.script}`).toBe(true)
  expect(after.url).toMatch(/^app:\/\/libre\/index\.html/)
})

test('the page cannot read files of the computer', async () => {
  const secret = path.join(tmp, 'private.txt')
  fs.writeFileSync(secret, 'private')
  fs.writeFileSync(path.join(tmp, 'private.js'), 'window.privateRan = true')
  await expect(nav('/jobs')).toBeVisible()
  const found = await page.evaluate(
    async ([secretUrl, scriptUrl]) => {
      const tryFetch = (url: string) =>
        fetch(url).then(
          async (r) => `${r.status} ${await r.text()}`,
          () => 'failed',
        )
      const tryScript = (url: string) =>
        new Promise<string>((resolve) => {
          const script = document.createElement('script')
          script.src = url
          script.onload = () => resolve('loaded')
          script.onerror = () => resolve('failed')
          document.body.append(script)
        })
      const request = new XMLHttpRequest()
      const viaXhr = await new Promise<string>((resolve) => {
        request.onload = () => resolve(request.responseText)
        request.onerror = () => resolve('failed')
        try {
          request.open('GET', secretUrl)
          request.send()
        } catch {
          resolve('failed')
        }
      })
      return {
        fetched: await tryFetch(secretUrl),
        viaXhr,
        script: await tryScript(scriptUrl),
        ran: 'privateRan' in window,
        outside: await tryFetch('app://libre/..%2f..%2fpackage.json'),
        otherHost: await tryFetch('app://other/index.html'),
        own: (await tryFetch('app://libre/index.html')).slice(0, 3),
        protocol: location.protocol,
      }
    },
    [pathToFileURL(secret).href, pathToFileURL(path.join(tmp, 'private.js')).href],
  )
  expect(found).toEqual({
    fetched: 'failed',
    viaXhr: 'failed',
    script: 'failed',
    ran: false,
    outside: '404 ',
    otherHost: 'failed',
    own: '200',
    protocol: 'app:',
  })
})

test('a weakly stored key needs a confirmation, and never reaches files or the page', async () => {
  const KEY = 'sk-e2e-secret-4242'
  await nav('/settings').click()
  await expect(
    page.getByText('Prompts, including unpublished ideas, go to the provider you choose.'),
  ).toBeVisible()

  // A preset adds the provider at once, so its card can take the key.
  await page.getByRole('button', { name: 'OpenAI', exact: true }).click()
  const row = page.getByRole('region', { name: 'Provider openai' })
  await expect(row.getByText('No key')).toBeVisible()
  await row.getByLabel('API key').fill(KEY)
  await row.getByRole('button', { name: 'Save key' }).click()
  await expect(row.getByText(/without real encryption/)).toBeVisible()
  expect(fs.existsSync(path.join(tmp, 'profile', 'keys.json'))).toBe(false)

  await row.getByRole('button', { name: 'Store it anyway' }).click()
  await expect(row.getByText('Key stored')).toBeVisible()
  await expect(row.getByLabel('API key')).toHaveValue('')
  await expect(page.getByRole('link', { name: 'core.ac.uk' })).toBeVisible()
  await row.getByLabel('Model to test with').fill('any')
  await row.getByRole('button', { name: 'Test' }).click()
  await expect(row.getByText('The key works with any.')).toBeVisible()

  // The provider's own model list fills the picker; one default serves every agent.
  await expect(page.getByText('2 models from openai')).toBeVisible()
  await page.getByRole('combobox', { name: 'Default model' }).fill('fake-small')
  await page.getByRole('button', { name: 'Save models' }).click()
  await expect(page.getByText('Models saved.')).toBeVisible()
  expect(await invoke('settings:get')).toMatchObject({
    providers: [{ id: 'openai', kind: 'openai', family: 'gpt' }],
    assignments: expect.arrayContaining([
      { agentId: 'planner', models: [{ providerId: 'openai', modelId: 'fake-small' }] },
      { agentId: 'drafting', models: [{ providerId: 'openai', modelId: 'fake-small' }] },
    ]),
  })

  const SOURCE_KEY = 'core-e2e-secret-4343'
  const core = page.getByRole('group', { name: 'CORE API key' })
  await core.getByLabel('CORE API key').fill(SOURCE_KEY)
  await core.getByRole('button', { name: 'Save key' }).click()
  await expect(core.getByText(/without real encryption/)).toBeVisible()
  await core.getByRole('button', { name: 'Store it anyway' }).click()
  await expect(core.getByText('Key stored')).toBeVisible()
  await page.getByLabel('Email address for Unpaywall').fill('me@uni.example')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect
    .poll(() => feature('context'))
    .toMatchObject({ hasCoreKey: true, settings: { unpaywallEmail: 'me@uni.example' } })
  expect(await feature('secret.leak')).toEqual({ url: '?key=[redacted]' })
  expect(await feature('secret.throw')).toBe('failed with [redacted]')
  expect(await page.content()).not.toContain(SOURCE_KEY)
  for (const file of ['keys.json', 'settings.json']) {
    expect(fs.readFileSync(path.join(tmp, 'profile', file), 'utf8')).not.toContain(SOURCE_KEY)
  }

  expect(await page.content()).not.toContain(KEY)
  for (const file of ['keys.json', 'settings.json']) {
    expect(fs.readFileSync(path.join(tmp, 'profile', file), 'utf8')).not.toContain(KEY)
  }

  // A fresh start can still read the key the researcher agreed to store.
  await app.close()
  await launch()
  await nav('/settings').click()
  const again = page.getByRole('region', { name: 'Provider openai' })
  await expect(again.getByText('Key stored')).toBeVisible()
  await again.getByLabel('Model to test with').fill('any')
  await again.getByRole('button', { name: 'Test' }).click()
  await expect(again.getByText('The key works with any.')).toBeVisible()
})

test('the first run asks for a model in the assistant, tests its key, and then gets out of the way', async () => {
  const KEY = 'sk-e2e-first-run-5151'
  // A project is open (the test opens one), but no key is stored: the assistant asks for a model.
  const card = () => page.getByRole('listitem', { name: 'Connect a model' })
  await expect(card()).toBeVisible()
  await expect(page.locator('nav[aria-label="Main"] a[href="#/assistant"]')).toHaveAttribute(
    'aria-current',
    'page',
  )

  // A free provider: Groq, with the key typed once and a model from its own list.
  await card().locator('label', { hasText: /^Groq/ }).click()
  await card().getByLabel('API key').fill(KEY)
  await card().getByRole('button', { name: 'Connect Groq' }).click()
  await card().getByRole('button', { name: 'Store it anyway' }).click()
  await expect(card().getByLabel('Model', { exact: true })).toHaveValue('fake-small')
  await card().getByLabel('Model', { exact: true }).fill('any')
  await card().getByRole('button', { name: 'Use this model' }).click()
  await expect(card()).toHaveCount(0)
  // The assistant now offers the next step.
  await expect(page.getByRole('listitem', { name: 'Next step' })).toBeVisible()

  expect(await invoke('settings:get')).toMatchObject({
    providers: [
      { id: 'groq', kind: 'openai-compatible', baseURL: 'https://api.groq.com/openai/v1' },
    ],
    assignments: expect.arrayContaining([
      { agentId: 'planner', models: [{ providerId: 'groq', modelId: 'any' }] },
    ]),
  })
  expect(await page.content()).not.toContain(KEY)
  for (const file of ['keys.json', 'settings.json']) {
    expect(fs.readFileSync(path.join(tmp, 'profile', file), 'utf8')).not.toContain(KEY)
  }

  // Setup is done, so the next start opens the project's conversation without the card.
  await app.close()
  await launch()
  await expect(page.getByRole('heading', { name: 'E2E project' })).toBeVisible()
  await expect(card()).toHaveCount(0)
})

test('the assistant runs a slash command and shows the agent at work', async () => {
  await expect(page.getByRole('heading', { name: 'E2E project' })).toBeVisible()
  const box = page.getByLabel('Message')
  await box.fill('/rev')
  await expect(page.getByRole('listbox', { name: 'Commands' })).toBeVisible()
  await box.press('Enter')
  await expect(box).toHaveValue('/review ')
  await box.press('Enter')
  // The writing module's review job starts; with fake models it ends one way or the other.
  await expect(page.getByText('Mock reviewing the draft')).toBeVisible()
  await box.fill('/nothing')
  await box.press('Escape')
  await box.press('Enter')
  await expect(page.getByText('There is no /nothing command.')).toBeVisible()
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

  await nav('/jobs').click()
  const jobs = page.getByRole('article', { name: 'test.demo' }).getByText('Waiting for you')
  await startJob('test.demo', { label: 'one' })
  await expect(jobs).toHaveCount(1)
  const hanging = feature('hang')
  await page.waitForTimeout(200)
  const firstPid = await killWorker()
  await expect
    .poll(async () => {
      const pid = await workerPid()
      return pid !== undefined && pid !== firstPid
    })
    .toBe(true)

  expect(await hanging).toMatch(/stopped unexpectedly/)
  await startJob('test.demo', { label: 'two' })
  await expect(jobs).toHaveCount(2)
  await nav('/approvals').click()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(2)

  await killWorker()
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown))
    .toEqual([expect.stringMatching(/stopped twice/)])
  expect(await workerPid()).toBeUndefined()
  // The window knows too: it no longer shows the project as open.
  await nav('/projects').click()
  await expect(page.getByText('No project is open.')).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: /stopped twice/ })).toBeVisible()
  await expect(page.getByText(/Open now/)).toHaveCount(0)
})
