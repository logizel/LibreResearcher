import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { _electron, type ElectronApplication, expect, type Page } from '@playwright/test'

// Shared by the integration tests. The smoke tests keep their own copy of `launch`.

const desktopDir = path.join(import.meta.dirname, '..')

export interface LaunchOptions {
  /** The app's own profile, so it never touches real settings, keys or the system keyring. */
  profileDir: string
  /** Test switches such as `LR_FAKE_MODELS`. Anything left out is switched off. */
  env?: Partial<Record<'LR_FAKE_PORTS' | 'LR_FAKE_MODELS' | 'LR_TEST_MODULE', '1'>> & {
    LR_E2E_PROJECT_DIR?: string
  }
}

export async function launchApp(
  opts: LaunchOptions,
): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  // The test runner may itself be Electron-as-Node; the app must start as a real Electron app.
  delete env.ELECTRON_RUN_AS_NODE
  // Switches from the shell must not leak in: each test says exactly which fakes it wants.
  for (const name of ['LR_FAKE_PORTS', 'LR_FAKE_MODELS', 'LR_TEST_MODULE', 'LR_E2E_PROJECT_DIR']) {
    delete env[name]
  }
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${opts.profileDir}`, '--password-store=basic'],
    cwd: desktopDir,
    env: { ...env, ...opts.env },
  })
  return { app, page: await app.firstWindow() }
}

/** A request to the app, sent by the page as a screen would. An error comes back as its message. */
export function invoker(page: Page) {
  const invoke = (channel: string, arg?: unknown): Promise<unknown> =>
    page.evaluate(
      ([channel, arg]) =>
        (window.libre.invoke as (c: string, a?: unknown) => Promise<unknown>)(
          channel as string,
          arg,
        ).catch((e: Error) => `Error: ${e.message}`),
      [channel, arg],
    )
  const feature = (module: string, name: string, input?: unknown) =>
    invoke('feature:call', { module, name, input })
  return { invoke, feature }
}

interface JobRow {
  id: string
  type: string
  status: string
  error: string | null
}

/** Starts a job and waits until it has finished. Fails with the job's own error. */
export async function runJob(
  page: Page,
  request: { module: string; type: string; input: unknown },
  timeout = 60_000,
): Promise<JobRow> {
  const { invoke } = invoker(page)
  const started = (await invoke('jobs:enqueue', request)) as JobRow | string
  if (typeof started === 'string') throw new Error(`${request.type} did not start: ${started}`)
  let job: JobRow | undefined
  await expect
    .poll(
      async () => {
        const jobs = (await invoke('jobs:list')) as JobRow[]
        job = jobs.find((j) => j.id === started.id)
        return job?.status
      },
      { timeout, message: `${request.type} did not finish` },
    )
    .toMatch(/^(succeeded|failed|cancelled)$/)
  if (job?.status !== 'succeeded') {
    throw new Error(`${request.type} ended as ${job?.status}: ${job?.error ?? 'no error'}`)
  }
  return job
}

/**
 * A small PDF with one page per entry of `pages`, each the content stream of that page. Its font
 * is `/F1` (Helvetica). Contents must be plain ASCII.
 */
export function makePdf(pages: string[]): Buffer {
  const objects: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((content, i) => {
    const id = 4 + i * 2
    objects[id] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`
    objects[id + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets.push(out.length)
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  if (!/^[\x20-\x7e\n]*$/.test(out)) throw new Error('PDF contents must be plain ASCII')
  return Buffer.from(out, 'ascii')
}

/** Serves `bytes` as a PDF on this computer only, and counts the downloads. */
export async function servePdf(
  bytes: Buffer,
): Promise<{ url: string; downloads(): number; close(): Promise<void> }> {
  let downloads = 0
  const server = http.createServer((req, res) => {
    if (req.url !== '/paper.pdf') {
      res.writeHead(404).end()
      return
    }
    downloads++
    res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': bytes.length })
    res.end(bytes)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/paper.pdf`,
    downloads: () => downloads,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}
