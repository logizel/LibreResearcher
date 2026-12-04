import { constants } from 'node:fs'
import fs, { type FileHandle } from 'node:fs/promises'
import path from 'node:path'

const OUTSIDE = 'Only files inside the project folder can be read'

/**
 * `O_NOFOLLOW`: the last part of the path may not be a link (it was resolved just before).
 * `O_NONBLOCK`: opening a named pipe returns at once instead of waiting for a writer; the
 * file-type check below then refuses it. Both are 0 on Windows, which has neither.
 */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)

const isInside = (root: string, file: string) =>
  file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

/**
 * Where an open file really is, from the operating system. Only Linux tells us, through
 * `/proc/self/fd`. Returns null where that is not available.
 */
async function openedPath(fd: number): Promise<string | null> {
  if (process.platform !== 'linux') return null
  try {
    return await fs.readlink(`/proc/self/fd/${fd}`)
  } catch {
    return null
  }
}

/**
 * Reads a file of the project, such as `pdfs/a.pdf`. The path is relative, with `/`. It is refused if
 * it leads out of the folder, also through a link.
 *
 * The file is opened once, the opened file is checked, and the bytes come from that same handle. So
 * a program that swaps the file for a link after the path was checked cannot make us read a file
 * outside the project.
 *
 * - Linux: the check asks the system where the opened file is. This closes the gap fully.
 * - macOS and Windows: Node cannot ask that. The check makes sure the path still leads to the same
 *   file, inside the project, after it was opened. A program would have to swap a folder for a link
 *   and back, within microseconds, to get past it.
 */
export async function readProjectFile(
  projectDir: string,
  name: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const refuse = () => new Error(`${OUTSIDE}: ${JSON.stringify(name)}`)
  const parts = name.split('/')
  const plain = name !== '' && !/[\\:\0]/.test(name) && !path.isAbsolute(name)
  if (!plain || parts.includes('..')) throw refuse()

  const root = await fs.realpath(projectDir)
  let file: string
  try {
    file = await fs.realpath(path.join(root, ...parts))
  } catch {
    throw new Error(`There is no file ${name} in the project folder`)
  }
  // The real path, with every link followed, must still be inside.
  if (!isInside(root, file)) throw refuse()

  let handle: FileHandle
  try {
    handle = await fs.open(file, OPEN_FLAGS)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    // The file became a link between the check and the open.
    if (code === 'ELOOP' || code === 'EMLINK') throw refuse()
    if (code === 'ENOENT') throw new Error(`There is no file ${name} in the project folder`)
    throw e
  }
  try {
    const opened = await handle.stat()
    if (!opened.isFile()) throw new Error(`${name} is not a file`)

    const where = await openedPath(handle.fd)
    if (where !== null) {
      if (!isInside(root, where)) throw refuse()
    } else {
      // No system answer: the path must still be the real path of the very file we opened.
      const now = await fs.realpath(file).catch(() => null)
      const still = now === file ? await fs.stat(file).catch(() => null) : null
      if (!still || still.dev !== opened.dev || still.ino !== opened.ino) throw refuse()
    }

    // A copy of exactly these bytes: a Buffer can share its memory with other data.
    return new Uint8Array(await handle.readFile({ signal }))
  } finally {
    await handle.close()
  }
}
