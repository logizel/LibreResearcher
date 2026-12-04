import fs from 'node:fs/promises'
import path from 'node:path'

export interface LockOptions {
  signal?: AbortSignal
  /** How often the owner marks the lock as still in use. */
  heartbeatMs?: number
  /** A lock whose owner has not marked it for this long is taken over. */
  staleMs?: number
  /** How long to wait between tries while another process holds the lock. */
  retryMs?: number
}

const DEFAULTS = { heartbeatMs: 10_000, staleMs: 60_000, retryMs: 250 }

/** Locks held in this process, by lock folder, so calls from one process wait in line. */
const queues = new Map<string, Promise<unknown>>()

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const done = () => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    const timer = setTimeout(done, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', stop, { once: true })
  })
}

/** True if a process with this id exists. A process of another user counts as existing. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** True if the lock's owner has gone away or stopped marking it. */
async function isStale(dir: string, staleMs: number): Promise<boolean> {
  try {
    const owner = JSON.parse(await fs.readFile(path.join(dir, 'owner.json'), 'utf8')) as {
      pid?: unknown
    }
    if (typeof owner.pid === 'number' && owner.pid !== process.pid && !alive(owner.pid)) return true
    const { mtimeMs } = await fs.stat(path.join(dir, 'owner.json'))
    return Date.now() - mtimeMs > staleMs
  } catch {
    // No owner file yet: the owner may be about to write it. Judge by the folder's age.
    try {
      const { mtimeMs } = await fs.stat(dir)
      return Date.now() - mtimeMs > staleMs
    } catch {
      return false
    }
  }
}

async function acquire(
  dir: string,
  opts: Required<Omit<LockOptions, 'signal'>>,
  signal?: AbortSignal,
) {
  await fs.mkdir(path.dirname(dir), { recursive: true })
  for (;;) {
    signal?.throwIfAborted()
    try {
      await fs.mkdir(dir)
      await fs.writeFile(
        path.join(dir, 'owner.json'),
        JSON.stringify({ pid: process.pid, since: new Date().toISOString() }),
      )
      return
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    if (await isStale(dir, opts.staleMs)) {
      await fs.rm(dir, { recursive: true, force: true })
      continue
    }
    await sleep(opts.retryMs, signal)
  }
}

/**
 * Runs `fn` while holding the lock `dir`, a folder: creating a folder is atomic on every system. One
 * caller at a time, in this process and across processes, such as `pnpm dev` and `pnpm dev:fake`
 * sharing a profile. A lock left by a process that crashed is taken over.
 */
export async function withLock<T>(
  dir: string,
  fn: () => Promise<T>,
  options: LockOptions = {},
): Promise<T> {
  const opts = { ...DEFAULTS, ...options }
  const { signal } = options
  const before = queues.get(dir) ?? Promise.resolve()
  let release!: () => void
  const mine = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = before.then(() => mine)
  queues.set(dir, queued)
  try {
    // Wait for the callers before us in this process. Their failures are theirs.
    await Promise.race([
      before.catch(() => {}),
      new Promise<never>((_resolve, reject) => {
        if (signal?.aborted) reject(signal.reason)
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    ])
    await acquire(dir, opts, signal)
    const owner = path.join(dir, 'owner.json')
    const heartbeat = setInterval(() => {
      const now = new Date()
      fs.utimes(owner, now, now).catch(() => {})
    }, opts.heartbeatMs)
    try {
      return await fn()
    } finally {
      clearInterval(heartbeat)
      await fs.rm(dir, { recursive: true, force: true })
    }
  } finally {
    release()
    if (queues.get(dir) === queued) queues.delete(dir)
  }
}
