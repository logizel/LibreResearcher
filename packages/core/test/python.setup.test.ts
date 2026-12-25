import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createPythonSetup, type PythonProgress, type PythonSetupConfig } from '../src/index'

// A fake uv, a shell script, stands in for the real one, so these tests need no network. They run
// where shell scripts do. python.real.test.ts tries the real uv.
describe.skipIf(process.platform === 'win32')('Python setup', () => {
  const tmpDirs: string[] = []
  const servers: http.Server[] = []
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
    for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  function tmp(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre python setup ü-'))
    tmpDirs.push(dir)
    return dir
  }

  /**
   * The fake uv. It writes each call to `calls.log` beside the data folder's `python` folder, and
   * does what the real one does for the commands we use. Its Python prints its version for the check
   * and echoes its arguments and some variables otherwise.
   */
  const fakeUv = (version: string) => `#!/bin/sh
log="$UV_CACHE_DIR/../calls.log"
mkdir -p "$UV_CACHE_DIR"
echo "$*" >> "$log"
case "$1" in
  --version) echo "uv ${version} (fake)" ;;
  python) mkdir -p "$UV_PYTHON_INSTALL_DIR/$3" ;;
  venv)
    for last; do :; done
    mkdir -p "$last/bin"
    cat > "$last/bin/python" <<EOF
#!/bin/sh
if [ "\\$1" = "-c" ] && [ "\\$3" = "" ]; then echo "$4"; exit 0; fi
echo "args: \\$*"
echo "nousersite=\\$PYTHONNOUSERSITE utf8=\\$PYTHONUTF8 extra=\\$EXTRA secret=\\$LR_TEST_SECRET"
pwd
EOF
    chmod +x "$last/bin/python" ;;
  pip) case "$*" in *nothing==*) echo "no such package: nothing" >&2; exit 1 ;; esac ;;
esac
`

  /** Packs the fake uv the way uv's real release does, and serves it. */
  async function release(opts: { version?: string; sha256?: string } = {}) {
    const dir = tmp()
    fs.mkdirSync(path.join(dir, 'uv-test'))
    fs.writeFileSync(path.join(dir, 'uv-test', 'uv'), fakeUv(opts.version ?? '9.9.9'))
    const archive = path.join(dir, 'uv-test.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', dir, 'uv-test'])
    const bytes = fs.readFileSync(archive)
    let downloads = 0
    const server = http.createServer((_req, res) => {
      downloads++
      res.end(bytes)
    })
    servers.push(server)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const config: PythonSetupConfig = {
      uvVersion: '9.9.9',
      pythonVersion: '3.12.99',
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/uv-test.tar.gz`,
      asset: {
        file: 'uv-test.tar.gz',
        sha256: opts.sha256 ?? createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length,
        exe: 'uv-test/uv',
      },
    }
    return { config, downloads: () => downloads }
  }

  function calls(dataDir: string): string[] {
    const log = path.join(dataDir, 'python', 'calls.log')
    return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []
  }

  it('downloads uv, installs Python, creates the environment, and does it only once', async () => {
    const { config, downloads } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    const progress: PythonProgress[] = []
    const { python } = await setup.ensurePython({ dataDir, onProgress: (p) => progress.push(p) })

    expect(python).toBe(path.join(dataDir, 'python', 'env', 'bin', 'python'))
    const env = path.join(dataDir, 'python', 'env')
    expect(calls(dataDir)).toEqual([
      '--version',
      'python install 3.12.99 --no-bin --managed-python',
      `venv --clear --python 3.12.99 --managed-python --no-python-downloads ${env}`,
    ])
    expect(progress.map((p) => p.stage)).toEqual([
      ...progress.filter((p) => p.stage === 'download-uv').map(() => 'download-uv'),
      'install-python',
      'create-env',
    ])
    expect(progress[0]?.message).toMatch(/^Downloading uv 9\.9\.9 \(0\.0 of \d+\.\d MB\)$/)
    expect(progress.at(-1)?.message).toBe('Creating the Python environment')
    // Only uv's own folder and Python's are left: the download and unpacked files are gone.
    expect(fs.readdirSync(path.join(dataDir, 'python', 'tmp'))).toEqual([])

    const again: PythonProgress[] = []
    await createPythonSetup(config).ensurePython({ dataDir, onProgress: (p) => again.push(p) })
    expect(again).toEqual([])
    expect(calls(dataDir)).toHaveLength(3)
    expect(downloads()).toBe(1)
  })

  it('sets up once when several callers ask at the same time', async () => {
    const { config, downloads } = await release()
    const dataDir = tmp()
    const a = createPythonSetup(config)
    const b = createPythonSetup(config)
    await Promise.all([
      a.ensurePython({ dataDir }),
      a.ensurePython({ dataDir }),
      b.ensurePython({ dataDir }),
    ])
    expect(downloads()).toBe(1)
    expect(calls(dataDir).filter((c) => c.startsWith('python install'))).toHaveLength(1)
  })

  it('installs pinned packages once, and replaces a package with another version', async () => {
    const { config } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    const progress: PythonProgress[] = []
    const onProgress = (p: PythonProgress) => progress.push(p)
    await setup.installPythonPackages(['Docling==2.15.0', 'six==1.17.0'], { dataDir, onProgress })
    await setup.installPythonPackages(['six==1.17.0', 'docling==2.15.0'], { dataDir })
    await setup.installPythonPackages(['six==1.16.0'], { dataDir })

    const python = path.join(dataDir, 'python', 'env', 'bin', 'python')
    expect(calls(dataDir).filter((c) => c.startsWith('pip'))).toEqual([
      `pip install --python ${python} docling==2.15.0 six==1.17.0`,
      `pip install --python ${python} six==1.16.0`,
    ])
    expect(progress.at(-1)?.message).toBe('Installing docling==2.15.0, six==1.17.0')
    const marker = JSON.parse(fs.readFileSync(path.join(dataDir, 'python', 'env.json'), 'utf8'))
    expect(marker).toEqual({
      uv: '9.9.9',
      python: '3.12.99',
      packages: ['docling==2.15.0', 'six==1.16.0'],
    })
  })

  it('installs from another https index when asked, and refuses other addresses', async () => {
    const { config, downloads } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    await setup.installPythonPackages(['torch==2.5.1'], {
      dataDir,
      indexUrl: 'https://download.pytorch.org/whl/cpu',
    })
    const python = path.join(dataDir, 'python', 'env', 'bin', 'python')
    expect(calls(dataDir).filter((c) => c.startsWith('pip'))).toEqual([
      `pip install --python ${python} --index-url https://download.pytorch.org/whl/cpu torch==2.5.1`,
    ])
    for (const indexUrl of ['http://example.org/simple', 'https://u:p@example.org/', 'nope']) {
      await expect(
        setup.installPythonPackages(['six==1.17.0'], { dataDir, indexUrl }),
      ).rejects.toThrow(/package index address/)
    }
    expect(downloads()).toBe(1)
  })

  it('takes no package newer than a given day', async () => {
    const { config } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    await setup.installPythonPackages(['docling==2.15.0'], { dataDir, before: '2025-02-10' })
    expect(calls(dataDir).filter((c) => c.startsWith('pip'))[0]).toContain(
      '--exclude-newer 2025-02-10 docling==2.15.0',
    )
    await expect(
      setup.installPythonPackages(['six==1.17.0'], { dataDir, before: '--index-url=x' }),
    ).rejects.toThrow(/is not a day/)
  })

  it('refuses a package that is not pinned, before anything is set up', async () => {
    const { config, downloads } = await release()
    const dataDir = tmp()
    await expect(
      createPythonSetup(config).installPythonPackages(['docling'], { dataDir }),
    ).rejects.toThrow(/not a pinned package/)
    expect(downloads()).toBe(0)
  })

  it('reports a failed package install with uv’s message, and records nothing', async () => {
    const { config } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    await setup.installPythonPackages(['six==1.17.0'], { dataDir })
    await expect(setup.installPythonPackages(['nothing==1.0'], { dataDir })).rejects.toThrow(
      'uv pip install failed (exit 1): no such package: nothing',
    )
    const marker = JSON.parse(fs.readFileSync(path.join(dataDir, 'python', 'env.json'), 'utf8'))
    expect(marker.packages).toEqual(['six==1.17.0'])
  })

  it('runs scripts with a clean environment, in the given folder', async () => {
    const { config } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    const cwd = tmp()
    process.env.LR_TEST_SECRET = 'sk-not-for-python'
    try {
      const result = await setup.runPython(['-m', 'docling', 'a b.pdf'], {
        dataDir,
        cwd,
        env: { EXTRA: 'given' },
      })
      expect(result.code).toBe(0)
      expect(result.stdout.split('\n')).toEqual([
        'args: -m docling a b.pdf',
        'nousersite=1 utf8=1 extra=given secret=',
        fs.realpathSync(cwd),
        '',
      ])
    } finally {
      delete process.env.LR_TEST_SECRET
    }
  })

  it('refuses a download with the wrong checksum, and keeps no uv', async () => {
    const { config } = await release({ sha256: 'f'.repeat(64) })
    const dataDir = tmp()
    await expect(createPythonSetup(config).ensurePython({ dataDir })).rejects.toThrow(
      /damaged or was changed/,
    )
    expect(fs.existsSync(path.join(dataDir, 'python', 'uv', '9.9.9'))).toBe(false)
    expect(fs.existsSync(path.join(dataDir, 'python', 'setup.lock'))).toBe(false)
  })

  it('refuses a uv that says it is another version', async () => {
    const { config } = await release({ version: '1.0.0' })
    const dataDir = tmp()
    await expect(createPythonSetup(config).ensurePython({ dataDir })).rejects.toThrow(
      'The downloaded uv says it is "uv 1.0.0 (fake)", not uv 9.9.9',
    )
  })

  it('sets everything up again when the pinned versions change', async () => {
    const { config } = await release()
    const dataDir = tmp()
    await createPythonSetup(config).installPythonPackages(['six==1.17.0'], { dataDir })
    const newer = { ...config, pythonVersion: '3.12.100' }
    await createPythonSetup(newer).ensurePython({ dataDir })
    expect(calls(dataDir).slice(-2)).toEqual([
      'python install 3.12.100 --no-bin --managed-python',
      `venv --clear --python 3.12.100 --managed-python --no-python-downloads ${path.join(dataDir, 'python', 'env')}`,
    ])
    const marker = JSON.parse(fs.readFileSync(path.join(dataDir, 'python', 'env.json'), 'utf8'))
    // The new environment is empty: callers install their packages again.
    expect(marker).toEqual({ uv: '9.9.9', python: '3.12.100', packages: [] })
  })

  it('sets the environment up again when it was removed', async () => {
    const { config } = await release()
    const dataDir = tmp()
    await createPythonSetup(config).ensurePython({ dataDir })
    fs.rmSync(path.join(dataDir, 'python', 'env'), { recursive: true })
    await createPythonSetup(config).ensurePython({ dataDir })
    expect(calls(dataDir).filter((c) => c.startsWith('venv'))).toHaveLength(2)
  })

  it('runs a script after the environment was removed while the app ran', async () => {
    const { config } = await release()
    const setup = createPythonSetup(config)
    const dataDir = tmp()
    await setup.runPython(['first'], { dataDir })
    fs.rmSync(path.join(dataDir, 'python', 'env'), { recursive: true })
    const result = await setup.runPython(['second'], { dataDir })
    expect(result.stdout).toMatch(/^args: second\n/)
  })

  it('stops when aborted, and a later call finishes the setup', async () => {
    const { config } = await release()
    const dataDir = tmp()
    await expect(
      createPythonSetup(config).ensurePython({
        dataDir,
        signal: AbortSignal.abort(new Error('cancelled')),
      }),
    ).rejects.toThrow('cancelled')
    await expect(createPythonSetup(config).ensurePython({ dataDir })).resolves.toBeDefined()
  })
})
