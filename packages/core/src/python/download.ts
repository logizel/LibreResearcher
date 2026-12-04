import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'

export interface DownloadProgress {
  received: number
  /** From the expected size. */
  total: number
}

export interface DownloadOptions {
  url: string
  /** Where the file goes. It only appears there once its checksum is right. */
  dest: string
  sha256: string
  /** The exact size. A larger download is stopped. */
  size: number
  signal?: AbortSignal
  onProgress?: (p: DownloadProgress) => void
  fetch?: typeof fetch
}

/** Reports at most about every 1 % of the download, plus the start and the end. */
const STEPS = 100

/**
 * Downloads a file and checks its SHA-256 before it is used. The bytes are written to `<dest>.part`
 * and renamed to `dest` only when the size and checksum match, so a broken or changed download never
 * appears at `dest`.
 */
export async function downloadVerified(opts: DownloadOptions): Promise<void> {
  const { url, dest, sha256, size, signal, onProgress } = opts
  const doFetch = opts.fetch ?? fetch
  const part = `${dest}.part`
  const response = await doFetch(url, { signal, redirect: 'follow' })
  if (!response.ok || !response.body) {
    throw new Error(`Downloading ${url} failed: the server answered ${response.status}`)
  }

  const hash = createHash('sha256')
  const file = await fs.open(part, 'w')
  let received = 0
  let reported = -1
  const report = () => {
    const step = Math.floor((received / size) * STEPS)
    if (step === reported) return
    reported = step
    onProgress?.({ received, total: size })
  }
  try {
    report()
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      signal?.throwIfAborted()
      received += chunk.byteLength
      if (received > size) {
        throw new Error(`Downloading ${url} failed: it is larger than the expected ${size} bytes`)
      }
      hash.update(chunk)
      await file.write(chunk)
      report()
    }
    await file.sync()
  } catch (e) {
    await file.close()
    await fs.rm(part, { force: true })
    throw e
  }
  await file.close()

  const actual = hash.digest('hex')
  if (received !== size || actual !== sha256) {
    await fs.rm(part, { force: true })
    throw new Error(
      `The download from ${url} is damaged or was changed: expected ${size} bytes with SHA-256 ${sha256}, got ${received} bytes with ${actual}`,
    )
  }
  await fs.rename(part, dest)
}
