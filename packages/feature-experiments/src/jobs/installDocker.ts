import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { JobContext, JobHandler } from '@libre/contracts'
import { baseEnv } from '@libre/core'
import { createDocker } from '../docker/cli'
import { exec } from '../docker/exec'
import { dockerStatus } from '../docker/status'
import { type InstallDockerInput, InstallDockerInputSchema, JOB_TYPES } from '../protocol'

/** Docker Inc's Apple team, which signs Docker Desktop for macOS. */
export const DOCKER_TEAM_ID = '9BNSXJN65R'
const MAX_INSTALLER_BYTES = 3 * 1024 ** 3
const START_WAIT_MS = 10 * 60_000

export function installerUrl(platform: NodeJS.Platform, arch: string): string {
  const cpu = arch === 'arm64' ? 'arm64' : 'amd64'
  if (platform === 'darwin') return `https://desktop.docker.com/mac/main/${cpu}/Docker.dmg`
  if (platform === 'win32') {
    return `https://desktop.docker.com/win/main/${cpu}/Docker%20Desktop%20Installer.exe`
  }
  throw new Error('On Linux, install Docker with the steps on the Experiments screen.')
}

export interface InstallDeps {
  platform?: NodeJS.Platform
  arch?: string
  fetch?: typeof fetch
  run?: typeof exec
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  ready?: (signal: AbortSignal) => Promise<boolean>
}

const sleepFor = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })

/** Downloads to `<dest>.part` and renames when complete, reporting progress. */
async function download(ctx: JobContext, url: string, dest: string, doFetch: typeof fetch) {
  const response = await doFetch(url, { signal: ctx.signal, redirect: 'follow' })
  if (!response.ok || !response.body)
    throw new Error(`Downloading Docker Desktop failed: the server answered ${response.status}.`)
  const total = Number(response.headers.get('content-length') ?? 0)
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  const part = `${dest}.part`
  const file = await fsp.open(part, 'w')
  let received = 0
  let lastStep = -1
  try {
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      ctx.signal.throwIfAborted()
      received += chunk.byteLength
      if (received > MAX_INSTALLER_BYTES)
        throw new Error('The Docker Desktop download is unexpectedly large.')
      await file.write(chunk)
      const step = total ? Math.floor((received / total) * 100) : -1
      if (step !== lastStep) {
        lastStep = step
        ctx.progress(
          `Downloading Docker Desktop (${(received / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB)`,
          {
            experiment: 'Docker setup',
            ...(total ? { done: Math.min(received, total), total } : {}),
          },
        )
      }
    }
  } finally {
    await file.close()
  }
  if (total && received !== total) throw new Error('The Docker Desktop download was cut off.')
  await fsp.rename(part, dest)
}

async function installMac(ctx: JobContext, dmg: string, run: typeof exec) {
  const mount = await fsp.mkdtemp(path.join(os.tmpdir(), 'libre-docker-'))
  const attach = await run(
    '/usr/bin/hdiutil',
    ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, dmg],
    { signal: ctx.signal },
  )
  if (attach.code !== 0)
    throw new Error(`The Docker Desktop disk image could not be opened: ${attach.stderr.trim()}`)
  try {
    const app = path.join(mount, 'Docker.app')
    // Check who signed it before anything runs with administrator rights.
    const verify = await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {
      signal: ctx.signal,
    })
    const info = await run('/usr/bin/codesign', ['-dv', '--verbose=2', app], { signal: ctx.signal })
    if (verify.code !== 0 || !info.stderr.includes(`TeamIdentifier=${DOCKER_TEAM_ID}`)) {
      throw new Error(
        'The downloaded Docker Desktop is not signed by Docker Inc. It was not installed.',
      )
    }
    ctx.progress('Installing Docker Desktop. macOS asks for your password once.', {
      experiment: 'Docker setup',
    })
    // The paths travel as arguments, so `quoted form of` protects them from the shell.
    const script = [
      'on run argv',
      'do shell script quoted form of (item 1 of argv) & " --accept-license --user=" & quoted form of (item 2 of argv) with administrator privileges',
      'end run',
    ]
    const installer = path.join(app, 'Contents', 'MacOS', 'install')
    const install = await run(
      '/usr/bin/osascript',
      [...script.flatMap((line) => ['-e', line]), installer, os.userInfo().username],
      { signal: ctx.signal },
    )
    if (install.code !== 0)
      throw new Error(`Installing Docker Desktop failed or was cancelled: ${install.stderr.trim()}`)
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mount, '-quiet'], {}).catch(() => undefined)
    await fsp.rm(mount, { recursive: true, force: true }).catch(() => undefined)
  }
  await run('/usr/bin/open', ['-a', '/Applications/Docker.app'], {})
}

/** PowerShell gets the file through the environment, never through its command text. */
const WINDOWS_SIGNATURE = `$s = Get-AuthenticodeSignature -LiteralPath $env:LR_FILE
[pscustomobject]@{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress`

async function installWindows(ctx: JobContext, exe: string, run: typeof exec) {
  const system = process.env.SystemRoot ?? 'C:\\Windows'
  const powershell = path.win32.join(
    system,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  const encoded = Buffer.from(WINDOWS_SIGNATURE, 'utf16le').toString('base64')
  const check = await run(
    powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { signal: ctx.signal, env: { LR_FILE: exe } },
  )
  let signer: { status?: string; subject?: string } = {}
  try {
    signer = JSON.parse(check.stdout.trim())
  } catch {
    // Treated as unsigned below.
  }
  if (
    signer.status !== 'Valid' ||
    !/(^|,\s*)O="?Docker,? Inc\.?"?(,|$)/i.test(signer.subject ?? '')
  ) {
    throw new Error(
      'The downloaded Docker Desktop is not signed by Docker Inc. It was not installed.',
    )
  }
  ctx.progress('Installing Docker Desktop for your account', { experiment: 'Docker setup' })
  // A per-user install needs no administrator rights (docs.docker.com, "Install Docker Desktop on Windows").
  const install = await run(exe, ['install', '--user', '--quiet', '--accept-license'], {
    signal: ctx.signal,
  })
  if (install.code !== 0)
    throw new Error(
      `Installing Docker Desktop failed with code ${install.code}. ${install.stderr.trim()}`,
    )
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
  const desktop = path.win32.join(local, 'Programs', 'DockerDesktop', 'Docker Desktop.exe')
  // Detached: `exec` would end Docker Desktop with this job.
  if (fs.existsSync(desktop)) {
    spawn(desktop, [], { detached: true, stdio: 'ignore', env: baseEnv() })
      .on('error', () => undefined)
      .unref()
  }
}

/**
 * Installs Docker Desktop on macOS or Windows, after the researcher accepted Docker's terms on the
 * Experiments screen, then waits for it to start. A restart of Windows does not lose the job: it
 * runs again when the project opens, and finds Docker installed.
 */
export function createInstallDockerJob(deps: InstallDeps = {}): JobHandler<InstallDockerInput> {
  return {
    type: JOB_TYPES.installDocker,
    input: InstallDockerInputSchema,
    limits: { maxSteps: 20, maxMs: 2 * 60 * 60_000, maxAttempts: 2 },
    async run(ctx) {
      const platform = deps.platform ?? process.platform
      const run = deps.run ?? exec
      const sleep = deps.sleep ?? sleepFor
      const ready =
        deps.ready ??
        (async (signal) => (await dockerStatus(createDocker(), { signal })).state === 'ready')
      if (await ready(ctx.signal)) return { ok: true, alreadyReady: true }

      const done = ctx.getCheckpoint<{ installed?: boolean }>()?.installed === true
      if (!done) {
        const url = installerUrl(platform, deps.arch ?? process.arch)
        const file = path.join(
          ctx.dataDir,
          'downloads',
          platform === 'darwin' ? 'Docker.dmg' : 'Docker Desktop Installer.exe',
        )
        await download(ctx, url, file, deps.fetch ?? fetch)
        ctx.step()
        if (platform === 'darwin') await installMac(ctx, file, run)
        else await installWindows(ctx, file, run)
        await fsp.rm(file, { force: true })
        ctx.audit({
          actor: 'researcher',
          action: 'docker.installed',
          model: null,
          promptHash: null,
          detail: { platform, licenseAccepted: true },
        })
        ctx.checkpoint({ installed: true })
        ctx.step()
      }

      ctx.progress('Waiting for Docker Desktop to start', { experiment: 'Docker setup' })
      const deadline = Date.now() + START_WAIT_MS
      while (Date.now() < deadline) {
        if (await ready(ctx.signal)) return { ok: true }
        await sleep(5_000, ctx.signal)
      }
      throw new Error(
        'Docker Desktop is installed but has not started. Open Docker Desktop (restart the computer if it asks), then press Check again on the Experiments screen.',
      )
    },
  }
}
