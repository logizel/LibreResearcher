/**
 * The exact uv and Python the app installs. Changing a version here makes every computer set up a
 * fresh environment on its next use.
 *
 * To move to a newer uv: take each asset's SHA-256 from the release page on GitHub
 * (https://github.com/astral-sh/uv/releases), and the newest 3.12 patch that this uv knows from its
 * release notes. Never take a checksum from the same download it is meant to check.
 */
export const UV_VERSION = '0.13.12'

/** uv 0.13.12 ships this build of CPython 3.12. */
export const PYTHON_VERSION = '3.12.16'

export interface UvAsset {
  /** The file name on the release page. */
  file: string
  /** Its SHA-256, in lowercase hex. */
  sha256: string
  /** Its size in bytes. A download larger than this is stopped. */
  size: number
  /** The path of the uv program inside the archive. */
  exe: string
}

/** One asset per system and chip that Electron runs on and uv supports. */
const ASSETS: Record<string, UvAsset> = {
  'linux-x64': {
    file: 'uv-x86_64-unknown-linux-gnu.tar.gz',
    sha256: '0bc2e0afabc7791518b20545e54bc5dec8c401b4063ce4b5060133a73210f8ee',
    size: 17_324_785,
    exe: 'uv-x86_64-unknown-linux-gnu/uv',
  },
  'linux-arm64': {
    file: 'uv-aarch64-unknown-linux-gnu.tar.gz',
    sha256: '33566e9a9736a658745e843cae59e9d749c46b370ec1a96394a1bbae4cfc64bc',
    size: 16_358_414,
    exe: 'uv-aarch64-unknown-linux-gnu/uv',
  },
  'darwin-x64': {
    file: 'uv-x86_64-apple-darwin.tar.gz',
    sha256: 'ed4e96c5b2c69dc1d3f0866ad5e3b659eeb6bd3e0f2dcf60b7c7d8fa39e77e72',
    size: 17_673_278,
    exe: 'uv-x86_64-apple-darwin/uv',
  },
  'darwin-arm64': {
    file: 'uv-aarch64-apple-darwin.tar.gz',
    sha256: 'd905e1a64548255c3ed1235fc933e5f7d0d5b7351d2b458c715d47577fe1412c',
    size: 14_648_604,
    exe: 'uv-aarch64-apple-darwin/uv',
  },
  'win32-x64': {
    file: 'uv-x86_64-pc-windows-msvc.zip',
    sha256: '12c4aa5774d2924cbc8b9b7a6b351951f9dfc5d7f11995742ed558434114bd1d',
    size: 15_723_714,
    exe: 'uv.exe',
  },
  'win32-arm64': {
    file: 'uv-aarch64-pc-windows-msvc.zip',
    sha256: '7c824762c7e6b38f30b3284876b58aa891373e67b759f9b70e0dfc2b4d2e2765',
    size: 16_003_579,
    exe: 'uv.exe',
  },
}

/** The uv asset for this system and chip. Throws for one that has none. */
export function uvAssetFor(platform: string, arch: string): UvAsset {
  const asset = ASSETS[`${platform}-${arch}`]
  if (!asset) {
    throw new Error(
      `Python cannot be set up on this computer (${platform}, ${arch}): uv has no build for it`,
    )
  }
  return asset
}

export const uvDownloadUrl = (asset: UvAsset) =>
  `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${asset.file}`
