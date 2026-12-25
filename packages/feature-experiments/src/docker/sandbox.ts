import os from 'node:os'
import { type Docker, tail } from './cli'
import type { ExecResult } from './exec'
import { IMAGE_REF } from './image'

/** Every container this area starts carries this label, so it can be found and removed. */
export const LABEL = 'io.libreresearcher.experiments'
export const JOB_LABEL = `${LABEL}.job`

export interface Mount {
  kind: 'bind' | 'volume'
  /** A folder or file on this computer (`bind`), or a Docker volume's name (`volume`). */
  source: string
  /** Where it appears in the container. */
  target: string
  readonly: boolean
}

export interface ContainerSpec {
  /** Unique per container. A container left with this name is removed first. */
  name: string
  jobId: string
  /** False: no network at all (`--network none`). */
  network: boolean
  memoryGb: number
  cpus: number
  /** `uid:gid` to run as, or null for the image's user. See `hostUser`. */
  user: string | null
  mounts: Mount[]
  env: Record<string, string>
  /** The image to run. The experiment image when left out. */
  image?: string
  command: string[]
}

/**
 * One field of `--mount`. Docker reads the value as CSV, so a path with a comma or a quote must be
 * quoted. Every field is quoted, so no path can add a field of its own.
 */
const field = (key: string, value: string) => `"${`${key}=${value}`.replaceAll('"', '""')}"`

export function mountArg(mount: Mount): string {
  return [
    field('type', mount.kind),
    field('source', mount.source),
    field('target', mount.target),
    ...(mount.readonly ? [field('readonly', 'true')] : []),
  ].join(',')
}

/**
 * Math libraries start a thread for every core of the computer, also those the container may not use.
 * The threads then wait for each other, and numpy runs several times slower.
 */
const threadLimits = (cpus: number): Record<string, string> => {
  const threads = String(Math.max(1, Math.floor(cpus)))
  return { OMP_NUM_THREADS: threads, OPENBLAS_NUM_THREADS: threads, MKL_NUM_THREADS: threads }
}

/**
 * The `docker run` arguments for a sandboxed container. The root file system is read-only, every
 * Linux capability is dropped, the process cannot gain more, memory (without swap), CPUs and the
 * number of processes are capped, and without `network` it has no network device but loopback.
 */
export function runArgs(spec: ContainerSpec): string[] {
  const memory = `${spec.memoryGb}g`
  const args = [
    'run',
    '--rm',
    '--init',
    '--name',
    spec.name,
    '--label',
    `${LABEL}=1`,
    '--label',
    `${JOB_LABEL}=${spec.jobId}`,
    '--network',
    spec.network ? 'bridge' : 'none',
    '--memory',
    memory,
    '--memory-swap',
    memory,
    '--cpus',
    String(spec.cpus),
    '--pids-limit',
    '1024',
    '--read-only',
    '--tmpfs',
    `/tmp:rw,exec,nosuid,nodev,size=${spec.memoryGb * 256}m`,
    '--shm-size',
    '256m',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
  ]
  if (spec.user) args.push('--user', spec.user)
  for (const mount of spec.mounts) args.push('--mount', mountArg(mount))
  const env = { ...threadLimits(spec.cpus), ...spec.env }
  for (const [key, value] of Object.entries(env)) args.push('--env', `${key}=${value}`)
  args.push(spec.image ?? IMAGE_REF, ...spec.command)
  return args
}

/**
 * Who the container runs as. On Linux with a normal Docker, the researcher's own ids, so files it
 * writes into the project belong to them. Rootless Docker maps the container's root to the
 * researcher already, and Docker Desktop (macOS, Windows) maps every file to them.
 */
export function hostUser(platform: NodeJS.Platform, rootless: boolean): string | null {
  if (platform !== 'linux' || rootless) return null
  const { uid, gid } = os.userInfo()
  return uid >= 0 && gid >= 0 ? `${uid}:${gid}` : null
}

export async function isRootless(docker: Docker, signal?: AbortSignal): Promise<boolean> {
  const info = await docker.run(['info', '--format', '{{json .SecurityOptions}}'], {
    signal,
    timeoutMs: 30_000,
  })
  return info.code === 0 && /rootless/i.test(info.stdout)
}

/** Removes containers by name or id. Best effort: a container that is not there is fine. */
export async function removeContainers(docker: Docker, names: string[]): Promise<void> {
  if (names.length === 0) return
  await docker.run(['rm', '--force', ...names], { timeoutMs: 60_000 }).catch(() => undefined)
}

/** Removes containers that an earlier attempt of this job left behind (the app crashed). */
export async function removeJobContainers(docker: Docker, jobId: string): Promise<void> {
  const listed = await docker
    .run(['ps', '--all', '--quiet', '--filter', `label=${JOB_LABEL}=${jobId}`], {
      timeoutMs: 60_000,
    })
    .catch(() => null)
  if (listed?.code !== 0) return
  await removeContainers(docker, listed.stdout.split(/\s+/).filter(Boolean))
}

export interface RunContainerOptions {
  signal?: AbortSignal
  timeoutMs: number
  logFile?: string
  maxLogBytes?: number
  maxCaptureBytes?: number
}

/**
 * Runs a sandboxed container to the end. Stopping the `docker` program does not stop its container,
 * so on a time-out or a cancel the container is removed by name.
 */
export async function runContainer(
  docker: Docker,
  spec: ContainerSpec,
  opts: RunContainerOptions,
): Promise<ExecResult> {
  await removeContainers(docker, [spec.name])
  let result: ExecResult
  try {
    result = await docker.run(runArgs(spec), {
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
      logFile: opts.logFile,
      maxLogBytes: opts.maxLogBytes,
      maxCaptureBytes: opts.maxCaptureBytes,
    })
  } catch (e) {
    await removeContainers(docker, [spec.name])
    throw e
  }
  if (result.timedOut) await removeContainers(docker, [spec.name])
  return result
}

/** Docker's own failures (exit codes 125 to 127) mean the container never ran the command. */
export function dockerFailed(result: ExecResult): string | null {
  if (result.code === 125 || result.code === 126 || result.code === 127) {
    return tail(result.stderr) || `docker exited with ${result.code}`
  }
  return null
}

/** Exit code 137 is SIGKILL: with a memory limit, most often the limit was reached. */
export function exitReason(result: ExecResult, memoryGb: number, minutes: number): string {
  if (result.timedOut) return `It ran longer than the limit of ${minutes} minutes.`
  if (result.code === 137)
    return `It was stopped, most likely at the memory limit of ${memoryGb} GB.`
  return `It exited with code ${result.code}.`
}

/**
 * The last line a failed script wrote to stderr, such as `HTTPError: HTTP Error 404: Not Found`,
 * with a space in front, or nothing. For Python it is the exception, which says most of why.
 */
export function lastErrorLine(result: ExecResult): string {
  const line = result.stderr
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1)
  return line ? ` Last error: ${line.slice(0, 200)}` : ''
}
