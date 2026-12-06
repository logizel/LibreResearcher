import dockerfile from '../../image/Dockerfile?raw'
import imageVersion from '../../image/VERSION?raw'
import { type Docker, tail } from './cli'

export const IMAGE_NAME = 'ghcr.io/logizel/libreresearcher-experiment'
export const IMAGE_VERSION = imageVersion.trim()
export const IMAGE_REF = `${IMAGE_NAME}:${IMAGE_VERSION}`
export const DOCKERFILE = dockerfile

const PULL_TIMEOUT_MS = 30 * 60_000
const BUILD_TIMEOUT_MS = 30 * 60_000

export interface EnsureImageOptions {
  signal?: AbortSignal
  onProgress?: (message: string) => void
}

/** One pull or build at a time per image in this process. */
const inFlight = new Map<string, Promise<'present' | 'pulled' | 'built'>>()

/**
 * Makes sure the experiment image is on this computer: already there, pulled from GitHub's
 * container registry, or, when the pull fails (not published yet, offline, blocked), built here
 * from the same Dockerfile.
 */
export function ensureImage(
  docker: Docker,
  opts: EnsureImageOptions = {},
): Promise<'present' | 'pulled' | 'built'> {
  const running = inFlight.get(IMAGE_REF)
  if (running) return running
  const work = ensure(docker, opts).finally(() => inFlight.delete(IMAGE_REF))
  inFlight.set(IMAGE_REF, work)
  return work
}

async function ensure(docker: Docker, opts: EnsureImageOptions) {
  const { signal, onProgress } = opts
  const inspect = await docker.run(['image', 'inspect', '--format', '{{.Id}}', IMAGE_REF], {
    signal,
    timeoutMs: 60_000,
  })
  if (inspect.code === 0) return 'present' as const

  onProgress?.('Downloading the experiment image')
  const pull = await docker.run(['pull', IMAGE_REF], {
    signal,
    timeoutMs: PULL_TIMEOUT_MS,
    onLine: (line) =>
      line.trim() && onProgress?.(`Downloading the experiment image: ${line.trim()}`),
  })
  if (pull.code === 0 && !pull.timedOut) return 'pulled' as const

  onProgress?.('Building the experiment image on this computer')
  const build = await docker.run(['build', '--tag', IMAGE_REF, '-'], {
    signal,
    stdin: DOCKERFILE,
    timeoutMs: BUILD_TIMEOUT_MS,
  })
  if (build.code === 0 && !build.timedOut) return 'built' as const

  const pullError = pull.timedOut ? 'it took too long' : tail(pull.stderr, 3) || 'no answer'
  const buildError = build.timedOut ? 'it took too long' : tail(build.stderr) || 'no answer'
  throw new Error(
    `The experiment image could not be downloaded (${pullError}) or built here: ${buildError}`,
  )
}
