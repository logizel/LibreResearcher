import dockerfile from '../../image/Dockerfile?raw'
import imageVersion from '../../image/VERSION?raw'
import leanDockerfile from '../../image-lean/Dockerfile?raw'
import leanVersion from '../../image-lean/VERSION?raw'
import { type Docker, tail } from './cli'

/** One image the sandbox runs: its name, and the Dockerfile to build it from when the pull fails. */
export interface ImageSpec {
  ref: string
  dockerfile: string
  /** What the progress calls it, such as "the experiment image". */
  label: string
  pullTimeoutMs: number
  buildTimeoutMs: number
}

/** Python experiments: uv and a few system libraries. */
export const EXPERIMENT_IMAGE: ImageSpec = {
  ref: `ghcr.io/logizel/libreresearcher-experiment:${imageVersion.trim()}`,
  dockerfile,
  label: 'the experiment image',
  pullTimeoutMs: 30 * 60_000,
  buildTimeoutMs: 30 * 60_000,
}

/**
 * Proofs: Lean 4 and Mathlib, about 6 GB. A build downloads Mathlib's compiled files, which can take
 * an hour on a slow connection.
 */
export const LEAN_IMAGE: ImageSpec = {
  ref: `ghcr.io/logizel/libreresearcher-lean:${leanVersion.trim()}`,
  dockerfile: leanDockerfile,
  label: 'the Lean image',
  pullTimeoutMs: 90 * 60_000,
  buildTimeoutMs: 120 * 60_000,
}

export const IMAGE_REF = EXPERIMENT_IMAGE.ref

export interface EnsureImageOptions {
  signal?: AbortSignal
  onProgress?: (message: string) => void
}

/** One pull or build at a time per image in this process. */
const inFlight = new Map<string, Promise<'present' | 'pulled' | 'built'>>()

/**
 * Makes sure an image is on this computer: already there, pulled from GitHub's container registry,
 * or, when the pull fails (not published yet, offline, blocked), built here from the same Dockerfile.
 */
export function ensureImage(
  docker: Docker,
  opts: EnsureImageOptions = {},
  image: ImageSpec = EXPERIMENT_IMAGE,
): Promise<'present' | 'pulled' | 'built'> {
  const running = inFlight.get(image.ref)
  if (running) return running
  const work = ensure(docker, opts, image).finally(() => inFlight.delete(image.ref))
  inFlight.set(image.ref, work)
  return work
}

async function ensure(docker: Docker, opts: EnsureImageOptions, image: ImageSpec) {
  const { signal, onProgress } = opts
  const inspect = await docker.run(['image', 'inspect', '--format', '{{.Id}}', image.ref], {
    signal,
    timeoutMs: 60_000,
  })
  if (inspect.code === 0) return 'present' as const

  onProgress?.(`Downloading ${image.label}`)
  const pull = await docker.run(['pull', image.ref], {
    signal,
    timeoutMs: image.pullTimeoutMs,
    onLine: (line) => line.trim() && onProgress?.(`Downloading ${image.label}: ${line.trim()}`),
  })
  if (pull.code === 0 && !pull.timedOut) return 'pulled' as const

  onProgress?.(`Building ${image.label} on this computer`)
  const build = await docker.run(['build', '--tag', image.ref, '-'], {
    signal,
    stdin: image.dockerfile,
    timeoutMs: image.buildTimeoutMs,
    onLine: (line) => line.trim() && onProgress?.(`Building ${image.label}: ${line.trim()}`),
  })
  if (build.code === 0 && !build.timedOut) return 'built' as const

  const pullError = pull.timedOut ? 'it took too long' : tail(pull.stderr, 3) || 'no answer'
  const buildError = build.timedOut ? 'it took too long' : tail(build.stderr) || 'no answer'
  const name = image.label.charAt(0).toUpperCase() + image.label.slice(1)
  throw new Error(`${name} could not be downloaded (${pullError}) or built here: ${buildError}`)
}
