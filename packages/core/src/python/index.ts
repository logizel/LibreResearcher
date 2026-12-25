import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { downloadVerified } from './download'
import { withLock } from './lock'
import { type RunOptions, type RunResult, runProgram } from './process'
import { PYTHON_VERSION, UV_VERSION, type UvAsset, uvAssetFor, uvDownloadUrl } from './release'

export type { RunResult } from './process'
export { PYTHON_VERSION, UV_VERSION } from './release'

/** What the setup is doing. `message` is ready to show, for example through `ctx.progress`. */
export type PythonProgress =
  | { stage: 'download-uv'; message: string; received: number; total: number }
  | { stage: 'install-python' | 'create-env' | 'install-packages'; message: string }

export interface PythonSetupOptions {
  /** The app's own folder: `ctx.dataDir`. Python lives in its `python` folder. */
  dataDir: string
  /** Pass `ctx.signal`. Aborting stops the download or the program that runs. */
  signal?: AbortSignal
  onProgress?: (p: PythonProgress) => void
}

export interface RunPythonOptions extends PythonSetupOptions, Omit<RunOptions, 'signal'> {}

export interface InstallPackagesOptions extends PythonSetupOptions {
  /**
   * Another package index, such as `https://download.pytorch.org/whl/cpu` for the torch without
   * CUDA (a few hundred MB instead of several GB on Linux). Only `https:` addresses are taken.
   */
  indexUrl?: string
  /**
   * Take no package that is newer than this day (`2025-02-10`). A pinned package says which other
   * packages it needs, but often not how new they may be: Docling 2.15 stops working with the
   * versions of a year later.
   */
  before?: string
}

/** For tests: another uv to download and another Python to ask it for. */
export interface PythonSetupConfig {
  uvVersion: string
  pythonVersion: string
  asset: UvAsset
  url: string
  fetch?: typeof fetch
}

interface Marker {
  uv: string
  python: string
  /** Installed packages as `name==version`, the name normalized. */
  packages: string[]
}

/** `name==version`, optionally with extras: `docling==2.15.0` or `pkg[extra]==1.0`. */
const SPEC =
  /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?==([A-Za-z0-9.+!_-]+)$/

/** A package index address: `https:` only, with no user name or password in it. */
function checkIndexUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`"${raw}" is not a package index address`)
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error(`"${raw}" is not an https package index address without a password`)
  }
  return url.href
}

/** The name rules of Python packages: case and runs of `-`, `_` and `.` do not matter. */
const normalizeName = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-')

/** Checks pinned package specs and returns them as `name==version` with normalized names. */
export function parsePackageSpecs(specs: readonly string[]): string[] {
  return specs.map((spec) => {
    const match = SPEC.exec(spec)
    if (!match) {
      throw new Error(
        `"${spec}" is not a pinned package. Write it as name==version, such as docling==2.15.0`,
      )
    }
    const [, name = '', extras = '', version = ''] = match
    return `${normalizeName(name)}${extras.toLowerCase()}==${version}`
  })
}

const nameOf = (spec: string) => spec.slice(0, spec.search(/[[=]/))

const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

const tail = (text: string) => text.trim().split(/\r?\n/).slice(-20).join('\n').slice(-4000)

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1)

/** Writes a file so that it is either there in full, or not changed at all. */
async function writeAtomic(file: string, text: string): Promise<void> {
  const temp = `${file}.${randomUUID()}.tmp`
  await fs.writeFile(temp, text)
  await fs.rename(temp, file)
}

/**
 * Python for the app: uv and a pinned Python in the app's data folder, with one environment shared
 * by all projects. Nothing needs admin rights. Each step is skipped once it is done.
 */
export function createPythonSetup(config: Partial<PythonSetupConfig> = {}) {
  const uvVersion = config.uvVersion ?? UV_VERSION
  const pythonVersion = config.pythonVersion ?? PYTHON_VERSION
  const windows = process.platform === 'win32'
  /** Python paths found in this process, by data folder. */
  const ready = new Map<string, string>()

  const asset = () => config.asset ?? uvAssetFor(process.platform, process.arch)

  function paths(dataDir: string) {
    const root = path.join(dataDir, 'python')
    const uvDir = path.join(root, 'uv', uvVersion)
    const env = path.join(root, 'env')
    return {
      root,
      uvDir,
      uv: path.join(uvDir, windows ? 'uv.exe' : 'uv'),
      uvReady: path.join(uvDir, '.ok'),
      pythons: path.join(root, 'pythons'),
      cache: path.join(root, 'cache'),
      env,
      python: windows ? path.join(env, 'Scripts', 'python.exe') : path.join(env, 'bin', 'python'),
      marker: path.join(root, 'env.json'),
      lock: path.join(root, 'setup.lock'),
      tmp: path.join(root, 'tmp'),
    }
  }
  type Paths = ReturnType<typeof paths>

  async function readMarker(p: Paths): Promise<Marker | null> {
    try {
      const m = JSON.parse(await fs.readFile(p.marker, 'utf8')) as Partial<Marker>
      if (m.uv !== uvVersion || m.python !== pythonVersion || !Array.isArray(m.packages))
        return null
      return {
        uv: m.uv,
        python: m.python,
        packages: m.packages.filter((s) => typeof s === 'string'),
      }
    } catch {
      return null
    }
  }

  async function runUv(p: Paths, args: string[], signal?: AbortSignal): Promise<RunResult> {
    const result = await runProgram(p.uv, args, {
      signal,
      env: {
        // Only our own settings: a uv.toml or uv settings of the user must not change what we do.
        UV_NO_CONFIG: '1',
        UV_CACHE_DIR: p.cache,
        UV_PYTHON_INSTALL_DIR: p.pythons,
        UV_NO_PROGRESS: '1',
      },
    })
    if (result.code !== 0) {
      throw new Error(
        `uv ${args.slice(0, 2).join(' ')} failed (exit ${result.code}): ${tail(result.stderr)}`,
      )
    }
    return result
  }

  /** Unpacks an archive with the system's own `tar`, which reads .tar.gz and, on Windows, .zip. */
  async function extract(archive: string, into: string, signal?: AbortSignal): Promise<void> {
    // Windows' own tar by its full path: another tar on the PATH (Git's) cannot read zip files.
    const tar = windows
      ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar'
    const result = await runProgram(tar, ['-xf', archive, '-C', into], { signal })
    if (result.code !== 0) throw new Error(`Unpacking uv failed: ${tail(result.stderr)}`)
  }

  async function ensureUv(p: Paths, opts: PythonSetupOptions): Promise<void> {
    if ((await exists(p.uvReady)) && (await exists(p.uv))) return
    const a = asset()
    const url = config.url ?? uvDownloadUrl(a)
    // Safe while holding the lock: nobody else is using them. Clears what a crash left behind.
    await fs.rm(p.uvDir, { recursive: true, force: true })
    await fs.rm(p.tmp, { recursive: true, force: true })
    await fs.mkdir(p.tmp, { recursive: true })
    const id = randomUUID()
    const archive = path.join(p.tmp, `${id}-${a.file}`)
    const unpacked = path.join(p.tmp, id)
    try {
      await downloadVerified({
        url,
        dest: archive,
        sha256: a.sha256,
        size: a.size,
        signal: opts.signal,
        fetch: config.fetch,
        onProgress: ({ received, total }) =>
          opts.onProgress?.({
            stage: 'download-uv',
            message: `Downloading uv ${uvVersion} (${megabytes(received)} of ${megabytes(total)} MB)`,
            received,
            total,
          }),
      })
      await fs.mkdir(unpacked)
      await extract(archive, unpacked, opts.signal)
      const program = path.join(unpacked, ...a.exe.split('/'))
      if (!(await fs.stat(program).catch(() => null))?.isFile()) {
        throw new Error(`The uv download has no ${a.exe}`)
      }
      if (!windows) await fs.chmod(program, 0o755)
      await fs.mkdir(p.uvDir, { recursive: true })
      await fs.rename(program, p.uv)
      const { stdout } = await runUv(p, ['--version'], opts.signal)
      if (!stdout.startsWith(`uv ${uvVersion}`)) {
        throw new Error(`The downloaded uv says it is "${stdout.trim()}", not uv ${uvVersion}`)
      }
      await fs.writeFile(p.uvReady, `${uvVersion}\n`)
      // Older versions of uv are no longer used.
      const all = await fs.readdir(path.dirname(p.uvDir))
      for (const version of all.filter((v) => v !== uvVersion)) {
        await fs.rm(path.join(path.dirname(p.uvDir), version), { recursive: true, force: true })
      }
    } finally {
      await fs.rm(archive, { force: true })
      await fs.rm(unpacked, { recursive: true, force: true })
    }
  }

  /** Sets up uv, Python and the environment where needed. Call it while holding the lock. */
  async function setUp(p: Paths, opts: PythonSetupOptions): Promise<Marker> {
    const marker = await readMarker(p)
    if (marker && (await exists(p.python))) return marker

    await ensureUv(p, opts)
    opts.onProgress?.({ stage: 'install-python', message: `Installing Python ${pythonVersion}` })
    await runUv(
      p,
      ['python', 'install', pythonVersion, '--no-bin', '--managed-python'],
      opts.signal,
    )
    opts.onProgress?.({ stage: 'create-env', message: 'Creating the Python environment' })
    await runUv(
      p,
      [
        'venv',
        '--clear',
        '--python',
        pythonVersion,
        '--managed-python',
        '--no-python-downloads',
        p.env,
      ],
      opts.signal,
    )
    const check = await runProgram(
      p.python,
      ['-c', 'import sys; print(".".join(map(str, sys.version_info[:3])))'],
      { signal: opts.signal },
    )
    if (check.code !== 0 || check.stdout.trim() !== pythonVersion) {
      throw new Error(
        `The new Python environment does not work: expected Python ${pythonVersion}, got "${check.stdout.trim()}" ${tail(check.stderr)}`,
      )
    }
    const fresh: Marker = { uv: uvVersion, python: pythonVersion, packages: [] }
    await writeAtomic(p.marker, JSON.stringify(fresh, null, 2))
    return fresh
  }

  const locked = <T>(p: Paths, opts: PythonSetupOptions, fn: () => Promise<T>) =>
    withLock(p.lock, fn, { signal: opts.signal })

  /**
   * Makes sure uv, Python and the shared environment are set up, and returns the environment's
   * Python. The first call downloads uv (about 17 MB) and Python (about 30 MB). Later calls return
   * at once.
   */
  async function ensurePython(opts: PythonSetupOptions): Promise<{ python: string }> {
    const p = paths(opts.dataDir)
    await locked(p, opts, () => setUp(p, opts))
    ready.set(opts.dataDir, p.python)
    return { python: p.python }
  }

  /**
   * Installs pinned packages (`name==version`) into the shared environment, setting it up first if
   * needed. Packages that are already there at that version are skipped. Another version of an
   * installed package replaces it.
   */
  async function installPythonPackages(
    specs: readonly string[],
    opts: InstallPackagesOptions,
  ): Promise<void> {
    const wanted = parsePackageSpecs(specs)
    const index = opts.indexUrl === undefined ? [] : ['--index-url', checkIndexUrl(opts.indexUrl)]
    if (opts.before !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(opts.before)) {
      throw new Error(`"${opts.before}" is not a day such as 2025-02-10`)
    }
    const newest = opts.before === undefined ? [] : ['--exclude-newer', opts.before]
    const p = paths(opts.dataDir)
    await locked(p, opts, async () => {
      const marker = await setUp(p, opts)
      const missing = wanted.filter((spec) => !marker.packages.includes(spec))
      if (missing.length === 0) return
      opts.onProgress?.({
        stage: 'install-packages',
        message: `Installing ${missing.join(', ')}`,
      })
      await runUv(
        p,
        ['pip', 'install', '--python', p.python, ...index, ...newest, ...missing],
        opts.signal,
      )
      const replaced = new Set(missing.map(nameOf))
      const packages = [...marker.packages.filter((s) => !replaced.has(nameOf(s))), ...missing]
      await writeAtomic(p.marker, JSON.stringify({ ...marker, packages }, null, 2))
    })
    ready.set(opts.dataDir, p.python)
  }

  /**
   * Runs the environment's Python with `args`, such as `['-m', 'docling', file]` or
   * `[script, '--out', dir]`, setting it up first if needed. No shell is used. Resolves with the
   * exit code and output, whatever the code is.
   *
   * The program sees only a cleaned environment (no API keys, no Python settings of the user) plus
   * `env`. It never loads packages from the user's own Python folders.
   */
  async function runPython(args: readonly string[], opts: RunPythonOptions): Promise<RunResult> {
    const run = (python: string) =>
      runProgram(python, args, {
        cwd: opts.cwd,
        signal: opts.signal,
        maxOutputBytes: opts.maxOutputBytes,
        env: {
          PYTHONNOUSERSITE: '1',
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          ...opts.env,
        },
      })
    const known = ready.get(opts.dataDir)
    if (known === undefined) return run((await ensurePython(opts)).python)
    try {
      return await run(known)
    } catch (e) {
      // The environment was removed while the app ran: set it up again, once.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || (await exists(known))) throw e
      ready.delete(opts.dataDir)
      return run((await ensurePython(opts)).python)
    }
  }

  return { ensurePython, installPythonPackages, runPython }
}

const shared = createPythonSetup()

/** See `createPythonSetup`. */
export const ensurePython = shared.ensurePython
/** See `createPythonSetup`. */
export const installPythonPackages = shared.installPythonPackages
/** See `createPythonSetup`. */
export const runPython = shared.runPython
