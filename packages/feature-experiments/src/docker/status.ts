import fs from 'node:fs'
import type { DockerStatus } from '../protocol'
import { type Docker, tail } from './cli'

interface VersionAnswer {
  Server?: {
    Version?: string
    Os?: string
    Components?: { Name?: string }[]
  } | null
}

const STATUS_TIMEOUT_MS = 15_000

/** `/etc/os-release` `ID`, such as `ubuntu`, or null. */
export function linuxDistro(read: (file: string) => string = (f) => fs.readFileSync(f, 'utf8')) {
  for (const file of ['/etc/os-release', '/usr/lib/os-release']) {
    try {
      const match = /^ID=("?)([^"\n]*)\1$/m.exec(read(file))
      if (match?.[2]) return match[2].toLowerCase()
    } catch {
      // Try the next file.
    }
  }
  return null
}

function parseVersion(stdout: string): VersionAnswer | null {
  try {
    return JSON.parse(stdout) as VersionAnswer
  } catch {
    return null
  }
}

/**
 * Asks Docker whether it can run experiments: installed, engine running, allowed to talk to it,
 * and running Linux containers.
 */
export async function dockerStatus(
  docker: Docker,
  opts: { platform?: NodeJS.Platform; distro?: string | null; signal?: AbortSignal } = {},
): Promise<DockerStatus> {
  const platform = opts.platform ?? process.platform
  const distro = platform === 'linux' ? (opts.distro ?? linuxDistro()) : null
  const base = { platform, distro, serverVersion: null }

  if (!docker.binary) {
    return { ...base, state: 'missing', detail: 'Docker is not installed on this computer.' }
  }

  let result: Awaited<ReturnType<Docker['run']>>
  try {
    result = await docker.run(['version', '--format', '{{json .}}'], {
      signal: opts.signal,
      timeoutMs: STATUS_TIMEOUT_MS,
    })
  } catch (e) {
    if (opts.signal?.aborted) throw e
    const message = e instanceof Error ? e.message : String(e)
    return { ...base, state: 'missing', detail: `Docker could not be started: ${message}` }
  }

  if (result.timedOut) {
    return { ...base, state: 'stopped', detail: 'Docker did not answer within 15 seconds.' }
  }

  const server = parseVersion(result.stdout)?.Server ?? null
  if (result.code === 0 && server?.Version) {
    if (server.Components?.some((c) => /podman/i.test(c.Name ?? ''))) {
      return {
        ...base,
        state: 'unsupported',
        serverVersion: server.Version,
        detail: 'This is Podman, not Docker. Experiments need Docker Engine or Docker Desktop.',
      }
    }
    if (server.Os && server.Os !== 'linux') {
      return {
        ...base,
        state: 'unsupported',
        serverVersion: server.Version,
        detail: `Docker runs ${server.Os} containers. Switch Docker Desktop to Linux containers.`,
      }
    }
    return { ...base, state: 'ready', serverVersion: server.Version, detail: null }
  }

  const error = tail(result.stderr) || tail(result.stdout) || `docker exited with ${result.code}`
  if (/permission denied/i.test(error)) {
    return {
      ...base,
      state: 'no-permission',
      detail: 'Your account may not use Docker yet. Add it to the docker group, then log in again.',
    }
  }
  return { ...base, state: 'stopped', detail: `Docker is installed but not running. ${error}` }
}
