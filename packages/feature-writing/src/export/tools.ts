import fs from 'node:fs/promises'
import path from 'node:path'
import { downloadVerified, runProgram, withLock } from '@libre/core'
import type { CitationStyle } from '../venues'

// Pandoc (and Typst, for PDF) are downloaded the first time the researcher exports, like uv for
// Python. Each file is pinned by version, size and SHA-256, taken from the GitHub release pages
// (the API's `digest`), never from the download itself.

export interface ToolAsset {
  file: string
  sha256: string
  size: number
}

export const PANDOC_VERSION = '3.14'
const PANDOC: Record<string, ToolAsset> = {
  'linux-x64': {
    file: 'pandoc-3.14-linux-amd64.tar.gz',
    sha256: 'c5f4720cdefb3f7bdc5d07202ef579feef0d1370773c873804dd8fdaa8c4f1b8',
    size: 36_635_549,
  },
  'linux-arm64': {
    file: 'pandoc-3.14-linux-arm64.tar.gz',
    sha256: 'c692f3d78a415741bbbac4cdbbbe26fa7edca1f43d2301b982fbf4009cc8cf7f',
    size: 39_208_196,
  },
  'darwin-arm64': {
    file: 'pandoc-3.14-arm64-macOS.zip',
    sha256: '58d6593884fec9d4424b641b92503c316d9c36decb2891ff8d73ae74dd3b6304',
    size: 43_712_865,
  },
  'darwin-x64': {
    file: 'pandoc-3.14-x86_64-macOS.zip',
    sha256: '891708579061e7b1c1a6ce0df30ebb3cb2b6d0ca045ed3c8554ab830c1e0c270',
    size: 27_490_795,
  },
  'win32-x64': {
    file: 'pandoc-3.14-windows-x86_64.zip',
    sha256: '0144b96e8c7b023fd382ec5ef5bdc475e873f1019d6fa72502492df2c9a94a3b',
    size: 43_614_099,
  },
}
// Windows on Arm runs the x64 build.
PANDOC['win32-arm64'] = PANDOC['win32-x64'] as ToolAsset

export const TYPST_VERSION = '0.15.1'
const TYPST: Record<string, ToolAsset> = {
  'linux-x64': {
    file: 'typst-x86_64-unknown-linux-musl.tar.xz',
    sha256: 'a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c',
    size: 17_462_992,
  },
  'linux-arm64': {
    file: 'typst-aarch64-unknown-linux-musl.tar.xz',
    sha256: '5aa8d74a3d906e60ea12a66ac2f37f8eef1b14cbad7182a745e393a10c23dcee',
    size: 16_216_812,
  },
  'darwin-arm64': {
    file: 'typst-aarch64-apple-darwin.tar.xz',
    sha256: '48f62ed034aa3a7978309579ac6ca00045e2ef0da73114e8af27cfd8e74dc05a',
    size: 14_438_168,
  },
  'darwin-x64': {
    file: 'typst-x86_64-apple-darwin.tar.xz',
    sha256: '7f9fdd9584866245de9a79e0add8f9236fae6f40a8a45e2c4771ccc14db4e0fa',
    size: 15_635_600,
  },
  'win32-x64': {
    file: 'typst-x86_64-pc-windows-msvc.zip',
    sha256: '19ce3551153c2fe7ee9fa2f95208310c8f4d3209fedb699e0333faf8913f6736',
    size: 22_463_684,
  },
  'win32-arm64': {
    file: 'typst-aarch64-pc-windows-msvc.zip',
    sha256: '4ab28e1b71ec3184d38d580ab797f499b6770d952b6b19167be5cea5c2662e14',
    size: 21_246_627,
  },
}

/** Citation styles from the CSL project's repository, pinned to one commit. */
export const CSL_COMMIT = 'eaff8c34fe7e4e9b10c583e53148a26895fdbbb5'
const CSL: Record<CitationStyle, { sha256: string; size: number }> = {
  ieee: {
    sha256: 'b4c7619fc16c45a31e4cc3271eab94ffe83192d3b4c7fc729470a3b459448de3',
    size: 17_587,
  },
  apa: { sha256: '3917def5fc951b104d64216c3373096042368b9704ba269ca83c14ebaba889fc', size: 85_817 },
  'association-for-computational-linguistics': {
    sha256: 'c3c99de2f114d45d2514e1121ea6a7632d7f174e7822e99a079ff3ecb59cfb64',
    size: 10_483,
  },
  'chicago-author-date': {
    sha256: '002fade78d7e4fe9d42936a16b43a8066b097013f6255df40b1bfba6631eff9b',
    size: 167_761,
  },
  'harvard-cite-them-right': {
    sha256: '0ca3d2c7c881cd98cdd81098b5349f5921edf430498aa9a5a41918621cf7cc45',
    size: 10_569,
  },
  'springer-lecture-notes-in-computer-science': {
    sha256: '2a39373f13af4ec0f5d5c1986e91c3312e1a5480457fef2604c7495fefd01d84',
    size: 5_999,
  },
}

export interface ToolOptions {
  dataDir: string
  signal?: AbortSignal
  progress?(message: string): void
  platform?: string
  arch?: string
  fetch?: typeof fetch
}

const exists = (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  )

async function findProgram(dir: string, name: string): Promise<string | null> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = await findProgram(full, name)
      if (found) return found
    } else if (entry.name === name) return full
  }
  return null
}

async function ensureTool(
  name: 'pandoc' | 'typst',
  version: string,
  assets: Record<string, ToolAsset>,
  url: (asset: ToolAsset) => string,
  opts: ToolOptions,
): Promise<string> {
  const platform = opts.platform ?? process.platform
  const arch = opts.arch ?? process.arch
  const asset = assets[`${platform}-${arch}`]
  if (!asset) throw new Error(`${name} has no build for this computer (${platform}, ${arch})`)
  const root = path.join(opts.dataDir, 'tools', name, version)
  const exe = platform === 'win32' ? `${name}.exe` : name
  const ready = path.join(root, 'ready')

  return withLock(
    path.join(opts.dataDir, 'tools', `${name}.lock`),
    async () => {
      if (await exists(ready)) {
        const program = (await fs.readFile(ready, 'utf8')).trim()
        if (await exists(program)) return program
      }
      await fs.rm(root, { recursive: true, force: true })
      await fs.mkdir(path.join(root, 'unpacked'), { recursive: true })
      const archive = path.join(root, asset.file)
      const mb = (n: number) => (n / 1e6).toFixed(1)
      await downloadVerified({
        url: url(asset),
        dest: archive,
        sha256: asset.sha256,
        size: asset.size,
        signal: opts.signal,
        fetch: opts.fetch,
        onProgress: (p) =>
          opts.progress?.(
            `Downloading ${name} ${version} (${mb(p.received)} of ${mb(p.total)} MB)`,
          ),
      })
      opts.progress?.(`Unpacking ${name}`)
      // The system's own tar reads .tar.gz, .tar.xz and, on macOS and Windows, .zip.
      const tar =
        platform === 'win32'
          ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
          : 'tar'
      const unpacked = await runProgram(tar, ['-xf', archive, '-C', path.join(root, 'unpacked')], {
        signal: opts.signal,
      })
      if (unpacked.code !== 0)
        throw new Error(`Unpacking ${name} failed: ${unpacked.stderr.slice(-500)}`)
      await fs.rm(archive, { force: true })
      const program = await findProgram(path.join(root, 'unpacked'), exe)
      if (!program) throw new Error(`The ${name} download has no ${exe}`)
      if (platform !== 'win32') await fs.chmod(program, 0o755)
      await fs.writeFile(ready, program)
      return program
    },
    { signal: opts.signal },
  )
}

/** Pandoc's program, downloaded the first time (about 40 MB). */
export function ensurePandoc(opts: ToolOptions): Promise<string> {
  return ensureTool(
    'pandoc',
    PANDOC_VERSION,
    PANDOC,
    (a) => `https://github.com/jgm/pandoc/releases/download/${PANDOC_VERSION}/${a.file}`,
    opts,
  )
}

/** Typst's program, which turns Pandoc's output into a PDF without LaTeX (about 20 MB). */
export function ensureTypst(opts: ToolOptions): Promise<string> {
  return ensureTool(
    'typst',
    TYPST_VERSION,
    TYPST,
    (a) => `https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/${a.file}`,
    opts,
  )
}

/** The citation style's CSL file, downloaded once. */
export async function ensureCsl(style: CitationStyle, opts: ToolOptions): Promise<string> {
  const pin = CSL[style]
  const dir = path.join(opts.dataDir, 'tools', 'csl', CSL_COMMIT)
  const file = path.join(dir, `${style}.csl`)
  if (await exists(file)) return file
  await fs.mkdir(dir, { recursive: true })
  opts.progress?.(`Downloading the ${style} citation style`)
  await downloadVerified({
    url: `https://raw.githubusercontent.com/citation-style-language/styles/${CSL_COMMIT}/${style}.csl`,
    dest: file,
    sha256: pin.sha256,
    size: pin.size,
    signal: opts.signal,
    fetch: opts.fetch,
  })
  return file
}
