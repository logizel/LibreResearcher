import { createHash } from 'node:crypto'
import path from 'node:path'
import { withLock } from '@libre/core'
import { z } from 'zod'
import { type Docker, tail } from './cli'
import { IMAGE_REF } from './image'
import { dockerFailed, exitReason, runContainer } from './sandbox'

/** uv's download cache, shared by every environment, so a package is downloaded once. */
export const UV_CACHE_VOLUME = 'libre-exp-uv-cache'

export interface EnvSpec {
  /** An exact Python version, such as `3.12.16`. */
  python: string
  /** Normalized `name==version` specs. */
  requirements: string[]
}

/** Same Python, same packages and same image: same environment, shared by every project. */
export function envHash(spec: EnvSpec): string {
  const key = JSON.stringify({
    image: IMAGE_REF,
    python: spec.python,
    requirements: [...spec.requirements].sort(),
  })
  return createHash('sha256').update(key).digest('hex')
}

export const envVolume = (hash: string) => `libre-exp-env-${hash.slice(0, 32)}`

/**
 * Runs as a fixed script; every value comes in through the environment, never through the script's
 * text. A finished environment is marked with its hash, so a second call does nothing. Packages
 * come as wheels only (`--no-build`): no package's own build code runs, and the result does not
 * depend on the compilers of the image.
 */
const INSTALL_SCRIPT = `set -eu
if [ -f /env/.ready ] && [ "$(cat /env/.ready)" = "$LR_ENV_HASH" ]; then
  echo "The environment is already set up."
  exit 0
fi
rm -rf /env/venv /env/python /env/.ready
uv python install "$LR_PYTHON"
uv venv --python "$LR_PYTHON" --no-python-downloads /env/venv
if [ -s /spec/requirements.txt ]; then
  uv pip install --python /env/venv/bin/python --no-build -r /spec/requirements.txt
fi
printf '%s' "$LR_ENV_HASH" > /env/.ready
`

const INSPECT_SCRIPT =
  'import json, platform, importlib.metadata as m\n' +
  "print(json.dumps({'python': platform.python_version(), 'packages': " +
  "{d.metadata['Name']: d.version for d in m.distributions() if d.metadata['Name']}}))"

const InspectSchema = z.object({
  python: z.string(),
  packages: z.record(z.string(), z.string()),
})
export type EnvInfo = z.infer<typeof InspectSchema>

export interface EnsureEnvOptions {
  jobId: string
  /** Holds `requirements.txt`, mounted read-only. */
  specDir: string
  /** For the lock that keeps two jobs from setting up the same environment at once. */
  dataDir: string
  memoryGb: number
  cpus: number
  timeoutMs: number
  logFile: string
  signal?: AbortSignal
}

/**
 * Installs the experiment's Python and packages into a Docker volume of its own, with the network
 * on (the researcher approved the packages). Runs later mount it read-only and without network.
 * Returns the exact versions, for every `Run`.
 */
export async function ensureEnv(
  docker: Docker,
  spec: EnvSpec,
  opts: EnsureEnvOptions,
): Promise<EnvInfo & { volume: string; hash: string }> {
  const hash = envHash(spec)
  const volume = envVolume(hash)
  const lockDir = path.join(opts.dataDir, 'experiments', 'locks', volume)

  await withLock(
    lockDir,
    async () => {
      const result = await runContainer(
        docker,
        {
          name: `lr-env-${hash.slice(0, 12)}-${opts.jobId.slice(-12)}`,
          jobId: opts.jobId,
          network: true,
          memoryGb: opts.memoryGb,
          cpus: opts.cpus,
          // The volume belongs to the image's root. Capabilities are still dropped.
          user: null,
          mounts: [
            { kind: 'volume', source: volume, target: '/env', readonly: false },
            { kind: 'volume', source: UV_CACHE_VOLUME, target: '/uv-cache', readonly: false },
            { kind: 'bind', source: opts.specDir, target: '/spec', readonly: true },
          ],
          env: {
            LR_ENV_HASH: hash,
            LR_PYTHON: spec.python,
            UV_CACHE_DIR: '/uv-cache',
            UV_PYTHON_INSTALL_DIR: '/env/python',
          },
          command: ['sh', '-c', INSTALL_SCRIPT],
        },
        { signal: opts.signal, timeoutMs: opts.timeoutMs, logFile: opts.logFile },
      )
      const failed = dockerFailed(result)
      if (failed) throw new Error(`Setting up Python failed: ${failed}`)
      if (result.code !== 0 || result.timedOut) {
        const minutes = Math.round(opts.timeoutMs / 60_000)
        throw new Error(
          `Setting up Python and the packages failed. ${exitReason(result, opts.memoryGb, minutes)} ${tail(result.stderr)}`.trim(),
        )
      }
    },
    { signal: opts.signal },
  )

  const inspected = await runContainer(
    docker,
    {
      name: `lr-inspect-${hash.slice(0, 12)}-${opts.jobId.slice(-12)}`,
      jobId: opts.jobId,
      network: false,
      memoryGb: 1,
      cpus: 1,
      user: null,
      mounts: [{ kind: 'volume', source: volume, target: '/env', readonly: true }],
      env: {},
      command: ['/env/venv/bin/python', '-c', INSPECT_SCRIPT],
    },
    { signal: opts.signal, timeoutMs: 120_000 },
  )
  if (inspected.code !== 0) {
    throw new Error(`Reading the installed versions failed: ${tail(inspected.stderr)}`)
  }
  let info: EnvInfo
  try {
    info = InspectSchema.parse(JSON.parse(inspected.stdout.trim()))
  } catch (e) {
    throw new Error(
      `The installed versions could not be read: ${e instanceof Error ? e.message : String(e)}`,
    )
  }
  return { ...info, volume, hash }
}
