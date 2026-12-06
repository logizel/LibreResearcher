import { spawn } from 'node:child_process'

export interface RunResult {
  /** The exit code, or null if the program was ended by a signal. */
  code: number | null
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  /** Added to the cleaned environment (see `baseEnv`). */
  env?: Record<string, string>
  /** Ends the program when aborted. The call then rejects with the signal's reason. */
  signal?: AbortSignal
  /** Most bytes kept of stdout and of stderr each. More ends the program with an error. */
  maxOutputBytes?: number
}

export const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024

/**
 * Variables a child program may see from the app's own environment: what programs need to find
 * the system, the user's folders, temporary space, language, proxies and certificates. Nothing
 * else, so no secret or Python setting of the app leaks in. Compared without case, as Windows does.
 */
const PASSED = new Set(
  [
    'PATH',
    'PATHEXT',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMDATA',
    'SYSTEMROOT',
    'SYSTEMDRIVE',
    'WINDIR',
    'COMSPEC',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
  ].map((k) => k.toUpperCase()),
)

/** The cleaned environment for child programs, plus `extra`. */
export function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && PASSED.has(key.toUpperCase())) env[key] = value
  }
  return { ...env, ...extra }
}

/**
 * Runs a program without a shell, so no argument is ever read as shell syntax. Resolves with its
 * exit code and output whatever the code is; rejects only if it cannot start, is aborted, or
 * prints more than `maxOutputBytes`.
 */
export function runProgram(file: string, args: readonly string[], opts: RunOptions = {}) {
  const limit = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  const { signal } = opts
  return new Promise<RunResult>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: baseEnv(opts.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    const sizes = { out: 0, err: 0 }
    let failure: unknown = null
    const fail = (e: unknown) => {
      if (failure !== null) return
      failure = e
      child.kill()
    }
    const collect = (into: Buffer[], key: 'out' | 'err', name: string) => (chunk: Buffer) => {
      sizes[key] += chunk.byteLength
      if (sizes[key] > limit) {
        fail(new Error(`${name} printed more than ${limit} bytes; write large results to a file`))
        return
      }
      into.push(chunk)
    }
    child.stdout.on('data', collect(out, 'out', file))
    child.stderr.on('data', collect(err, 'err', file))
    const onAbort = () => fail(signal?.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (e) => {
      // It never started, so no 'close' may follow.
      if (child.pid === undefined) {
        signal?.removeEventListener('abort', onAbort)
        reject(e)
      } else fail(e)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (failure !== null) return reject(failure)
      resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      })
    })
  })
}
