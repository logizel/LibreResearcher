import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type ExecOptions, type ExecResult, exec } from './exec'

/** Runs the `docker` program with these arguments. Tests replace it. */
export type DockerRun = (args: readonly string[], opts?: ExecOptions) => Promise<ExecResult>

export interface Docker {
  /** The `docker` program found, or null when Docker is not installed. */
  readonly binary: string | null
  run: DockerRun
}

/**
 * Docker settings of the researcher's own environment that the CLI needs to reach the right
 * engine (rootless Docker, Colima, a remote host). `@libre/core`'s `baseEnv` passes none of them.
 */
const DOCKER_VARS = [
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_CONFIG',
  'DOCKER_CERT_PATH',
  'DOCKER_TLS_VERIFY',
  'XDG_RUNTIME_DIR',
]

/** Where Docker puts its program besides the folders on PATH. An app opened from the Finder on
 * macOS gets a short PATH, and a program installed while the app runs is not on its PATH yet. */
export function dockerCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  const home = os.homedir()
  const exe = platform === 'win32' ? 'docker.exe' : 'docker'
  const onPath = (env.PATH ?? env.Path ?? '')
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, exe))
  if (platform === 'darwin') {
    return [
      ...onPath,
      '/usr/local/bin/docker',
      '/opt/homebrew/bin/docker',
      path.join(home, '.docker/bin/docker'),
      '/Applications/Docker.app/Contents/Resources/bin/docker',
      path.join(home, '.orbstack/bin/docker'),
    ]
  }
  if (platform === 'win32') {
    const programFiles = env.ProgramFiles ?? 'C:\\Program Files'
    const local = env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')
    return [
      ...onPath,
      path.win32.join(programFiles, 'Docker', 'Docker', 'resources', 'bin', exe),
      path.win32.join(local, 'Programs', 'DockerDesktop', 'resources', 'bin', exe),
    ]
  }
  return [...onPath, '/usr/bin/docker', '/usr/local/bin/docker', path.join(home, 'bin', 'docker')]
}

const isFile = (file: string) => {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

export function findDocker(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = isFile,
): string | null {
  return dockerCandidates(platform, env).find(exists) ?? null
}

/**
 * The environment of every `docker` call: the researcher's Docker settings, and the program's own
 * folder first on PATH, so its helpers (such as `docker-credential-desktop`) are found.
 */
export function dockerEnv(binary: string, env: NodeJS.ProcessEnv = process.env) {
  const extra: Record<string, string> = {}
  for (const key of DOCKER_VARS) {
    const value = env[key]
    if (value) extra[key] = value
  }
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  extra[pathKey] = [path.dirname(binary), env[pathKey]].filter(Boolean).join(path.delimiter)
  return extra
}

/** The real Docker of this computer. The program is looked up again on each call to `createDocker`. */
export function createDocker(): Docker {
  const binary = findDocker()
  return {
    binary,
    run(args, opts = {}) {
      if (!binary) return Promise.reject(new Error('Docker is not installed.'))
      return exec(binary, args, { ...opts, env: { ...dockerEnv(binary), ...opts.env } })
    },
  }
}

/** The last lines of a program's error output, short enough for a message. */
export function tail(text: string, lines = 15, chars = 2000): string {
  return text.trim().split(/\r?\n/).slice(-lines).join('\n').slice(-chars)
}
