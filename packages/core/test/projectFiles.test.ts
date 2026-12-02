import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readProjectFile } from '../src/index'

const tmpDirs: string[] = []
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'libre files ü-'))
  tmpDirs.push(root)
  const project = path.join(root, 'project')
  fs.mkdirSync(path.join(project, 'pdfs'), { recursive: true })
  fs.writeFileSync(path.join(project, 'pdfs', 'a.pdf'), Buffer.from([0, 255, 37, 80]))
  fs.writeFileSync(path.join(root, 'outside.txt'), 'private')
  // A folder whose name starts with the project's name is not inside the project.
  fs.mkdirSync(path.join(root, 'project-2'))
  fs.writeFileSync(path.join(root, 'project-2', 'b.txt'), 'private')
  return { root, project }
}

describe('readProjectFile', () => {
  it('reads a file inside the project as exactly its own bytes', async () => {
    const { project } = setup()
    const bytes = await readProjectFile(project, 'pdfs/a.pdf')
    expect([...bytes]).toEqual([0, 255, 37, 80])
    expect(Buffer.isBuffer(bytes)).toBe(false)
    expect(bytes.buffer.byteLength).toBe(4)
  })

  it.each([
    '../outside.txt',
    'pdfs/../../outside.txt',
    '../project-2/b.txt',
    'pdfs/../../project/../outside.txt',
    '..\\outside.txt',
    'pdfs\\a.pdf',
    '',
    '.',
    'pdfs',
    'C:/windows/x',
    'pdfs/a.pdf\0.txt',
  ])('refuses %j', async (name) => {
    const { project } = setup()
    await expect(readProjectFile(project, name)).rejects.toThrow()
  })

  it('refuses an absolute path, even into the project', async () => {
    const { root, project } = setup()
    for (const file of [path.join(root, 'outside.txt'), path.join(project, 'pdfs', 'a.pdf')]) {
      await expect(readProjectFile(project, file)).rejects.toThrow(/inside the project folder/)
    }
  })

  it('refuses links that lead out, and follows links that stay inside', async () => {
    const { root, project } = setup()
    fs.symlinkSync(path.join(root, 'outside.txt'), path.join(project, 'link.txt'))
    fs.symlinkSync(root, path.join(project, 'up'))
    fs.symlinkSync(path.join(project, 'pdfs', 'a.pdf'), path.join(project, 'inside.pdf'))
    await expect(readProjectFile(project, 'link.txt')).rejects.toThrow(/inside the project folder/)
    await expect(readProjectFile(project, 'up/outside.txt')).rejects.toThrow(
      /inside the project folder/,
    )
    expect(await readProjectFile(project, 'inside.pdf')).toHaveLength(4)
  })

  it('works when the project folder itself is reached through a link', async () => {
    const { root, project } = setup()
    const alias = path.join(root, 'alias')
    fs.symlinkSync(project, alias)
    expect(await readProjectFile(alias, 'pdfs/a.pdf')).toHaveLength(4)
  })

  it('a missing file is an error that names it', async () => {
    const { project } = setup()
    await expect(readProjectFile(project, 'pdfs/none.pdf')).rejects.toThrow(/pdfs\/none\.pdf/)
  })
})
