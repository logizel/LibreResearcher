import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { docExhibits } from '../doc'

/** Figures live in the project's `figures/` folder, named by their content. */
export const FIGURE_FILE = /^figures\/[0-9a-f]{16}\.(png|jpg)$/
export const MAX_FIGURE_BYTES = 20 * 1024 * 1024

/** The image type from its first bytes. Word, LaTeX and Typst all read PNG and JPEG. */
function imageType(bytes: Uint8Array): 'png' | 'jpg' | null {
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png'
  if (starts(0xff, 0xd8, 0xff)) return 'jpg'
  return null
}

/** Stores an image in the project and returns its path inside it. */
export async function storeFigure(projectDir: string, bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > MAX_FIGURE_BYTES) throw new Error('The image is larger than 20 MB.')
  const type = imageType(bytes)
  if (!type) throw new Error('A figure must be a PNG or JPEG image.')
  const name = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  const file = `figures/${name}.${type}`
  await fs.mkdir(path.join(projectDir, 'figures'), { recursive: true })
  await fs.writeFile(path.join(projectDir, file), bytes)
  return file
}

/** Copies the figures of these documents next to an exported paper, under the same names. */
export async function copyFigures(projectDir: string, outDir: string, docs: unknown[]) {
  const files = new Set(
    docs.flatMap((doc) => docExhibits(doc).flatMap((e) => (e.kind === 'figure' ? [e.file] : []))),
  )
  for (const file of files) {
    if (!FIGURE_FILE.test(file)) throw new Error(`"${file}" is not a figure of this project.`)
    await fs.mkdir(path.join(outDir, 'figures'), { recursive: true })
    await fs.copyFile(path.join(projectDir, file), path.join(outDir, file))
  }
  return [...files]
}
