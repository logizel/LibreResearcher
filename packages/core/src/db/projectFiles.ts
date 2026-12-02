import fs from 'node:fs/promises'
import path from 'node:path'

const OUTSIDE = 'Only files inside the project folder can be read'

/**
 * Reads a file of the project, such as `pdfs/a.pdf`. The path is relative, with `/`. It is refused if
 * it leads out of the folder, also through a link.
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
  if (!file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) throw refuse()
  if (!(await fs.stat(file)).isFile()) throw new Error(`${name} is not a file`)
  // A copy of exactly these bytes: a Buffer can share its memory with other data.
  return new Uint8Array(await fs.readFile(file, { signal }))
}
