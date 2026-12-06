import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { baseEnv } from '@libre/core'

export interface ExecOptions {
  /** Added to the cleaned environment of `@libre/core`'s `baseEnv`. */
  env?: Record<string, string>
  /** Written to the program's standard input, which is then closed. */
  stdin?: string
  /** Ends the program when aborted. The call then rejects with the signal's reason. */
  signal?: AbortSignal
  /** Ends the program after this long. The call resolves with `timedOut: true`. */
  timeoutMs?: number
  /** Most bytes kept of stdout and of stderr each, in memory. More is dropped, not an error. */
  maxCaptureBytes?: number
  /** Also append both outputs to this file, up to `maxLogBytes`. */
  logFile?: string
  maxLogBytes?: number
  /** Each complete line of stdout, as it arrives. */
  onLine?: (line: string) => void
}

export interface ExecResult {
  /** The exit code, or null if the program was ended by a signal. */
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

const DEFAULT_CAPTURE = 1024 * 1024
const DEFAULT_LOG = 10 * 1024 * 1024

/**
 * Runs a program without a shell, so no argument is ever read as shell syntax. Resolves with its
 * exit code whatever it is; rejects only if it cannot start or `signal` is aborted.
 */
export function exec(file: string, args: readonly string[], opts: ExecOptions = {}) {
  const capture = opts.maxCaptureBytes ?? DEFAULT_CAPTURE
  const maxLog = opts.maxLogBytes ?? DEFAULT_LOG
  const { signal } = opts

  return new Promise<ExecResult>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const child = spawn(file, args, {
      env: baseEnv(opts.env),
      stdio: [opts.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    })

    const log = opts.logFile ? fs.openSync(opts.logFile, 'a') : null
    let logged = 0
    let logFull = false
    const writeLog = (chunk: Buffer) => {
      if (log === null || logFull) return
      const room = maxLog - logged
      if (chunk.byteLength <= room) {
        fs.writeSync(log, chunk)
        logged += chunk.byteLength
        return
      }
      if (room > 0) fs.writeSync(log, chunk.subarray(0, room))
      fs.writeSync(log, `\n[The log reached ${maxLog} bytes. The rest was not kept.]\n`)
      logged = maxLog
      logFull = true
    }

    const out = { parts: [] as Buffer[], size: 0 }
    const err = { parts: [] as Buffer[], size: 0 }
    const keep = (into: typeof out, chunk: Buffer) => {
      const room = capture - into.size
      if (room <= 0) return
      const kept = chunk.byteLength <= room ? chunk : chunk.subarray(0, room)
      into.parts.push(kept)
      into.size += kept.byteLength
    }

    let pendingLine = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      keep(out, chunk)
      writeLog(chunk)
      if (opts.onLine) {
        const lines = (pendingLine + chunk.toString('utf8')).split(/\r?\n/)
        pendingLine = lines.pop() ?? ''
        for (const line of lines) opts.onLine(line)
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      keep(err, chunk)
      writeLog(chunk)
    })

    let failure: unknown = null
    let timedOut = false
    const stop = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
    const onAbort = () => {
      if (failure === null) failure = signal?.reason ?? new Error('Aborted')
      stop()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer =
      opts.timeoutMs === undefined
        ? null
        : setTimeout(() => {
            timedOut = true
            stop()
          }, opts.timeoutMs)

    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      signal?.removeEventListener('abort', onAbort)
      if (timer) clearTimeout(timer)
      if (log !== null) fs.closeSync(log)
    }

    child.on('error', (e) => {
      // It never started, so no 'close' follows.
      if (child.pid === undefined) {
        finish()
        reject(e)
      } else if (failure === null) {
        failure = e
        stop()
      }
    })
    child.on('close', (code) => {
      if (finished) return
      finish()
      if (failure !== null) return reject(failure)
      if (pendingLine && opts.onLine) opts.onLine(pendingLine)
      resolve({
        code,
        stdout: Buffer.concat(out.parts).toString('utf8'),
        stderr: Buffer.concat(err.parts).toString('utf8'),
        timedOut,
      })
    })

    if (opts.stdin !== undefined && child.stdin) {
      // A program that exits without reading its input must not crash the worker.
      child.stdin.on('error', () => {})
      child.stdin.end(opts.stdin)
    }
  })
}
