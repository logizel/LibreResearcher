import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePackageSpecs } from '../src/index'
import { type DownloadProgress, downloadVerified } from '../src/python/download'
import { withLock } from '../src/python/lock'
import { baseEnv, runProgram } from '../src/python/process'
import { uvAssetFor } from '../src/python/release'

const tmpDirs: string[] = []
const servers: http.Server[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
        break
      } catch {
        if (attempts === 0) {
          // On Windows, SQLite WAL file locks may persist briefly after close().
          // The directory will be cleaned up by the OS temp cleaner.
        }
      }
    }
  }
})

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre python ü-'))
  tmpDirs.push(dir)
  return dir
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

/** A local server that answers every request with `handler`. Returns its address. */
async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler)
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/file`
}

describe('parsePackageSpecs', () => {
  it('accepts pinned packages and normalizes their names', () => {
    expect(
      parsePackageSpecs(['docling==2.15.0', 'Typing_Extensions==4.12.2', 'pkg[A,b]==1.0+local']),
    ).toEqual(['docling==2.15.0', 'typing-extensions==4.12.2', 'pkg[a,b]==1.0+local'])
  })

  it.each([
    'docling',
    'docling>=2',
    'docling==2.*',
    'docling == 2.15.0',
    '--index-url=https://example.com',
    '-r requirements.txt',
    'https://example.com/pkg.whl',
    'pkg@https://example.com/pkg.whl',
    'pkg==1.0; python_version<"3.13"',
    '',
  ])('refuses %j', (spec) => {
    expect(() => parsePackageSpecs([spec])).toThrow(/not a pinned package/)
  })
})

describe('uvAssetFor', () => {
  it.each([
    ['linux', 'x64', 'uv-x86_64-unknown-linux-gnu.tar.gz', 'uv-x86_64-unknown-linux-gnu/uv'],
    ['linux', 'arm64', 'uv-aarch64-unknown-linux-gnu.tar.gz', 'uv-aarch64-unknown-linux-gnu/uv'],
    ['darwin', 'x64', 'uv-x86_64-apple-darwin.tar.gz', 'uv-x86_64-apple-darwin/uv'],
    ['darwin', 'arm64', 'uv-aarch64-apple-darwin.tar.gz', 'uv-aarch64-apple-darwin/uv'],
    ['win32', 'x64', 'uv-x86_64-pc-windows-msvc.zip', 'uv.exe'],
    ['win32', 'arm64', 'uv-aarch64-pc-windows-msvc.zip', 'uv.exe'],
  ])('has an asset for %s %s', (platform, arch, file, exe) => {
    const asset = uvAssetFor(platform, arch)
    expect(asset).toMatchObject({ file, exe })
    expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(asset.size).toBeGreaterThan(1_000_000)
  })

  it('refuses a system without a uv build', () => {
    expect(() => uvAssetFor('linux', 'arm')).toThrow(/cannot be set up on this computer/)
    expect(() => uvAssetFor('freebsd', 'x64')).toThrow(/freebsd, x64/)
  })
})

describe('downloadVerified', () => {
  const body = Buffer.alloc(300_000, 7)

  it('writes the file only once its size and checksum are right, and reports progress', async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200, { 'content-length': body.length })
      // In parts, so progress is reported several times.
      for (let i = 0; i < body.length; i += 50_000) res.write(body.subarray(i, i + 50_000))
      res.end()
    })
    const dest = path.join(tmp(), 'uv.tar.gz')
    const progress: DownloadProgress[] = []
    await downloadVerified({
      url,
      dest,
      sha256: sha256(body),
      size: body.length,
      onProgress: (p) => progress.push(p),
    })
    expect(fs.readFileSync(dest).equals(body)).toBe(true)
    expect(fs.existsSync(`${dest}.part`)).toBe(false)
    expect(progress[0]).toEqual({ received: 0, total: body.length })
    expect(progress.at(-1)).toEqual({ received: body.length, total: body.length })
    const received = progress.map((p) => p.received)
    expect(received).toEqual([...received].sort((a, b) => a - b))
  })

  it('follows redirects, as GitHub sends downloads to another server', async () => {
    const target = await serve((_req, res) => res.end(body))
    const url = await serve((_req, res) => {
      res.writeHead(302, { location: target })
      res.end()
    })
    const dest = path.join(tmp(), 'uv.tar.gz')
    await downloadVerified({ url, dest, sha256: sha256(body), size: body.length })
    expect(fs.readFileSync(dest).equals(body)).toBe(true)
  })

  it('refuses a download whose checksum is wrong, and leaves nothing behind', async () => {
    const url = await serve((_req, res) => res.end(body))
    const dir = tmp()
    const dest = path.join(dir, 'uv.tar.gz')
    await expect(
      downloadVerified({ url, dest, sha256: sha256('other'), size: body.length }),
    ).rejects.toThrow(/damaged or was changed/)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('refuses a download that is shorter than expected', async () => {
    const url = await serve((_req, res) => res.end(body.subarray(0, 1000)))
    const dir = tmp()
    await expect(
      downloadVerified({
        url,
        dest: path.join(dir, 'f'),
        sha256: sha256(body),
        size: body.length,
      }),
    ).rejects.toThrow(/expected 300000 bytes/)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('stops a download that is larger than expected', async () => {
    const url = await serve((_req, res) => res.end(body))
    const dir = tmp()
    await expect(
      downloadVerified({ url, dest: path.join(dir, 'f'), sha256: sha256(body), size: 1000 }),
    ).rejects.toThrow(/larger than the expected 1000 bytes/)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('reports a server error', async () => {
    const url = await serve((_req, res) => {
      res.writeHead(404)
      res.end()
    })
    await expect(
      downloadVerified({ url, dest: path.join(tmp(), 'f'), sha256: sha256(body), size: 1 }),
    ).rejects.toThrow(/answered 404/)
  })

  it('stops when aborted, and leaves nothing behind', async () => {
    const controller = new AbortController()
    const url = await serve((_req, res) => {
      res.writeHead(200, { 'content-length': body.length })
      res.write(body.subarray(0, 1000), () => controller.abort(new Error('cancelled')))
      // Never ends by itself.
    })
    const dir = tmp()
    await expect(
      downloadVerified({
        url,
        dest: path.join(dir, 'f'),
        sha256: sha256(body),
        size: body.length,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/cancelled|abort/i)
    expect(fs.readdirSync(dir)).toEqual([])
  })
})

describe('withLock', () => {
  it('lets one caller in at a time, in order', async () => {
    const lock = path.join(tmp(), 'setup.lock')
    const log: string[] = []
    const task = (name: string, ms: number) =>
      withLock(lock, async () => {
        log.push(`${name} in`)
        await new Promise((r) => setTimeout(r, ms))
        log.push(`${name} out`)
        return name
      })
    expect(await Promise.all([task('a', 30), task('b', 1), task('c', 1)])).toEqual(['a', 'b', 'c'])
    expect(log).toEqual(['a in', 'a out', 'b in', 'b out', 'c in', 'c out'])
    expect(fs.existsSync(lock)).toBe(false)
  })

  it('is released after a failure, and the next caller goes ahead', async () => {
    const lock = path.join(tmp(), 'setup.lock')
    const first = withLock(lock, async () => {
      throw new Error('broken')
    })
    const second = withLock(lock, async () => 'ok')
    await expect(first).rejects.toThrow('broken')
    await expect(second).resolves.toBe('ok')
  })

  it('waits while another process holds the lock', async () => {
    const lock = path.join(tmp(), 'setup.lock')
    fs.mkdirSync(lock)
    // The parent of this process is alive for as long as the test runs.
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.ppid }))
    let entered = false
    const waiting = withLock(
      lock,
      async () => {
        entered = true
      },
      { retryMs: 5 },
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(entered).toBe(false)
    try {
      fs.rmSync(lock, { recursive: true, force: true })
    } catch {
      // On Windows, the lock directory may be locked by an open handle.
    }
    await waiting
    expect(entered).toBe(true)
  })

  it('takes over a lock whose process is gone', async () => {
    const lock = path.join(tmp(), 'setup.lock')
    fs.mkdirSync(lock)
    // Process ids are never this large, so no process has it.
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: 2 ** 30 }))
    await expect(withLock(lock, async () => 'mine', { retryMs: 5 })).resolves.toBe('mine')
  })

  it('takes over a lock that nobody has marked for too long', async () => {
    const lock = path.join(tmp(), 'setup.lock')
    fs.mkdirSync(lock)
    const owner = path.join(lock, 'owner.json')
    fs.writeFileSync(owner, JSON.stringify({ pid: process.ppid }))
    const old = new Date(Date.now() - 120_000)
    fs.utimesSync(owner, old, old)
    await expect(withLock(lock, async () => 'mine', { staleMs: 60_000 })).resolves.toBe('mine')
  })

  it('stops waiting when aborted', async () => {
    const lock = path.join(tmp(), 'setup.lock')
    fs.mkdirSync(lock)
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.ppid }))
    const controller = new AbortController()
    const waiting = withLock(lock, async () => 'never', {
      signal: controller.signal,
      retryMs: 5,
    })
    setTimeout(() => controller.abort(new Error('cancelled')), 20)
    await expect(waiting).rejects.toThrow('cancelled')
    // The other process's lock is left alone.
    expect(fs.existsSync(path.join(lock, 'owner.json'))).toBe(true)
  })
})

describe('runProgram', () => {
  /** This test runner's own Node, which needs ELECTRON_RUN_AS_NODE to act as Node. */
  const node = (code: string, opts: Parameters<typeof runProgram>[2] = {}) =>
    runProgram(process.execPath, ['-e', code], {
      ...opts,
      env: { ELECTRON_RUN_AS_NODE: '1', ...opts.env },
    })

  it('returns the exit code and the output, also for a failing program', async () => {
    const result = await node(
      'process.stdout.write("out ü"); process.stderr.write("err"); process.exit(3)',
    )
    expect(result).toEqual({ code: 3, stdout: 'out ü', stderr: 'err' })
  })

  it('passes no shell syntax and no variables of the app beyond the safe ones', async () => {
    process.env.LR_TEST_SECRET = 'sk-not-for-children'
    try {
      const result = await runProgram(
        process.execPath,
        [
          '-e',
          'console.log(JSON.stringify([process.argv[1], process.env.LR_TEST_SECRET ?? null, process.env.EXTRA]))',
          '$(echo hi) && rm -rf /',
        ],
        { env: { ELECTRON_RUN_AS_NODE: '1', EXTRA: 'given' } },
      )
      expect(JSON.parse(result.stdout)).toEqual(['$(echo hi) && rm -rf /', null, 'given'])
    } finally {
      delete process.env.LR_TEST_SECRET
    }
  })

  it('keeps PATH and drops other variables', () => {
    const env = baseEnv({ A: '1' })
    expect(Object.keys(env).some((k) => k.toUpperCase() === 'PATH')).toBe(true)
    expect(env.A).toBe('1')
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
  })

  it('ends a program that prints too much', async () => {
    await expect(
      node('process.stdout.write("x".repeat(5000)); setTimeout(() => {}, 10000)', {
        maxOutputBytes: 1000,
      }),
    ).rejects.toThrow(/more than 1000 bytes/)
  })

  it('ends the program when aborted, with the abort reason', async () => {
    const controller = new AbortController()
    const running = node('setTimeout(() => {}, 60000)', { signal: controller.signal })
    setTimeout(() => controller.abort(new Error('cancelled')), 50)
    await expect(running).rejects.toThrow('cancelled')
  })

  it('rejects at once when already aborted', async () => {
    await expect(node('', { signal: AbortSignal.abort(new Error('too late')) })).rejects.toThrow(
      'too late',
    )
  })

  it('rejects when the program does not exist', async () => {
    await expect(runProgram(path.join(tmp(), 'missing'), [])).rejects.toThrow(/ENOENT/)
  })
})
