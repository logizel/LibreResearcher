import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

// `sharp` is not ours: `@huggingface/transformers` loads it for image models. It is loaded the same
// way here, from where the library finds it, and run inside Electron (like every test).
//
// On Linux, decoding any image (PNG, JPEG, WebP) crashes Electron with SIGSEGV: Electron leaks the
// system's glib into the process, and sharp's own libvips breaks on it (sharp's install docs,
// "Electron and Linux", and electron#46323). Every Electron process has it, the worker too, so a
// thread does not help. Encoding works. Text embeddings do not use sharp, so nothing breaks today;
// image models must not run in the app on Linux until that is fixed.
const transformers = createRequire(import.meta.url).resolve('@huggingface/transformers')

type Sharp = (
  input: Buffer,
  options?: { raw: { width: number; height: number; channels: 3 } },
) => {
  png(): { toBuffer(): Promise<Buffer> }
}
const sharp = createRequire(transformers)('sharp') as Sharp

// 2×1 pixels: red, blue.
const pixels = Buffer.from([255, 0, 0, 0, 0, 255])

/** Decodes a PNG in a separate Electron process, so a crash cannot take the test worker with it. */
function decodeInOwnProcess(png: Buffer) {
  const script = `
    const sharp = require('node:module').createRequire(${JSON.stringify(transformers)})('sharp')
    sharp(Buffer.from(${JSON.stringify(png.toString('base64'))}, 'base64'))
      .raw().toBuffer({ resolveWithObject: true })
      .then(({ data, info }) => console.log(JSON.stringify([info.width, info.height, [...data]])))
  `
  return spawnSync(process.execPath, ['-e', script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 30_000,
  })
}

describe('sharp inside Electron', () => {
  it('encodes an image', async () => {
    const png = await sharp(pixels, { raw: { width: 2, height: 1, channels: 3 } })
      .png()
      .toBuffer()
    // The PNG signature.
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it.skipIf(process.platform === 'linux')('decodes an image', async () => {
    const png = await sharp(pixels, { raw: { width: 2, height: 1, channels: 3 } })
      .png()
      .toBuffer()
    const run = decodeInOwnProcess(png)
    expect(run.signal, run.stderr).toBeNull()
    expect(JSON.parse(run.stdout)).toEqual([2, 1, [...pixels]])
  })
})
