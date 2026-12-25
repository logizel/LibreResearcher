import { createDocker, type Docker } from './docker/cli'
import { type EnvInfo, ensureEnv } from './docker/env'
import type { ExecResult } from './docker/exec'
import { ensureImage, LEAN_IMAGE } from './docker/image'
import {
  hostUser,
  isRootless,
  type Mount,
  removeJobContainers,
  runContainer,
} from './docker/sandbox'
import { dockerStatus } from './docker/status'
import type { DockerStatus } from './protocol'

export interface ScriptRun {
  jobId: string
  /** Unique per container, such as `lr-method-<run id>`. */
  name: string
  /** The script, as it appears in the container, such as `/work/method.py`. */
  script: string
  mounts: Mount[]
  env: Record<string, string>
  envVolume: string
  network: boolean
  memoryGb: number
  cpus: number
  timeoutMs: number
  logFile: string
  signal?: AbortSignal
}

/** One step of a proof check, in the Lean image. See `lean/check.sh`. */
export interface LeanRun {
  jobId: string
  name: string
  step: 'statement' | 'proof' | 'check'
  mounts: Mount[]
  env: Record<string, string>
  memoryGb: number
  cpus: number
  timeoutMs: number
  logFile: string
  signal?: AbortSignal
}

/** What the experiment job needs from Docker. Tests replace it. */
export interface Sandbox {
  status(signal?: AbortSignal): Promise<DockerStatus>
  ensureImage(signal: AbortSignal, onProgress: (message: string) => void): Promise<void>
  ensureEnv(
    spec: { python: string; requirements: string[] },
    opts: {
      jobId: string
      specDir: string
      dataDir: string
      memoryGb: number
      cpus: number
      timeoutMs: number
      logFile: string
      signal: AbortSignal
    },
  ): Promise<EnvInfo & { volume: string; hash: string }>
  /** Runs `python <script>` from the environment's volume, sandboxed. */
  runScript(run: ScriptRun): Promise<ExecResult>
  /** Makes sure the Lean image is here, pulled or built. */
  ensureLeanImage(signal: AbortSignal, onProgress: (message: string) => void): Promise<void>
  /** Runs one step of a proof check in the Lean image, with no network. */
  runLean(run: LeanRun): Promise<ExecResult>
  /** Removes containers an earlier attempt of this job left behind. */
  cleanupJob(jobId: string): Promise<void>
}

/** The real sandbox: Docker on this computer, found again for each job. */
export function createDockerSandbox(docker: Docker = createDocker()): Sandbox {
  let user: Promise<string | null> | null = null
  const userFor = (signal?: AbortSignal) => {
    user ??= isRootless(docker, signal).then((rootless) => hostUser(process.platform, rootless))
    return user
  }
  return {
    status: (signal) => dockerStatus(docker, { signal }),
    async ensureImage(signal, onProgress) {
      await ensureImage(docker, { signal, onProgress })
    },
    async ensureLeanImage(signal, onProgress) {
      await ensureImage(docker, { signal, onProgress }, LEAN_IMAGE)
    },
    async runLean(run) {
      return runContainer(
        docker,
        {
          name: run.name,
          jobId: run.jobId,
          network: false,
          memoryGb: run.memoryGb,
          cpus: run.cpus,
          user: await userFor(run.signal),
          mounts: run.mounts,
          env: run.env,
          image: LEAN_IMAGE.ref,
          command: ['/bin/sh', '/check/check.sh', run.step],
        },
        { signal: run.signal, timeoutMs: run.timeoutMs, logFile: run.logFile },
      )
    },
    ensureEnv: (spec, opts) => ensureEnv(docker, spec, opts),
    async runScript(run) {
      return runContainer(
        docker,
        {
          name: run.name,
          jobId: run.jobId,
          network: run.network,
          memoryGb: run.memoryGb,
          cpus: run.cpus,
          user: await userFor(run.signal),
          mounts: [
            { kind: 'volume', source: run.envVolume, target: '/env', readonly: true },
            ...run.mounts,
          ],
          env: run.env,
          command: ['/env/venv/bin/python', run.script],
        },
        { signal: run.signal, timeoutMs: run.timeoutMs, logFile: run.logFile },
      )
    },
    cleanupJob: (jobId) => removeJobContainers(docker, jobId),
  }
}
