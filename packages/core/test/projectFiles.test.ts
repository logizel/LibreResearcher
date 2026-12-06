import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readProjectFile } from '../src/index'

const tmpDirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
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

  describe('when the file is swapped while it is read', () => {
    /** Runs `swap` once, right after the path of `pdfs/a.pdf` was checked. */
    function swapAfterCheck(project: string, swap: () => void) {
      // The same function the code uses: on Windows, fs.realpathSync may spell a folder differently.
      const target = fs.realpathSync.native(path.join(project, 'pdfs', 'a.pdf'))
      const realpath = fsp.realpath.bind(fsp)
      let done = false
      vi.spyOn(fsp, 'realpath').mockImplementation(async (...args) => {
        const resolved = await realpath(...(args as Parameters<typeof realpath>))
        if (!done && resolved === target) {
          done = true
          swap()
        }
        return resolved
      })
    }

    /** Puts a folder with its own `a.pdf` outside the project and returns its path. */
    function secretFolder(root: string) {
      const secret = path.join(root, 'secret')
      fs.mkdirSync(secret)
      fs.writeFileSync(path.join(secret, 'a.pdf'), 'private')
      return secret
    }

    it('refuses the file when it became a link to a file outside', async () => {
      const { root, project } = setup()
      const file = path.join(project, 'pdfs', 'a.pdf')
      swapAfterCheck(project, () => {
        try {
          fs.rmSync(file)
        } catch {
          // On Windows, the file may be locked by an open handle.
        }
        fs.symlinkSync(path.join(root, 'outside.txt'), file)
      })
      await expect(readProjectFile(project, 'pdfs/a.pdf')).rejects.toThrow(
        /inside the project folder/,
      )
    })

    it('refuses the file when a folder on its path became a link to a folder outside', async () => {
      const { root, project } = setup()
      const secret = secretFolder(root)
      const pdfs = path.join(project, 'pdfs')
      swapAfterCheck(project, () => {
        fs.renameSync(pdfs, `${pdfs}-old`)
        fs.symlinkSync(secret, pdfs, 'dir')
      })
      await expect(readProjectFile(project, 'pdfs/a.pdf')).rejects.toThrow(
        /inside the project folder/,
      )
    })

    // Only Linux can say where an opened file is, so only Linux catches a folder that is swapped
    // back right after the open.
    it.runIf(process.platform === 'linux')(
      'refuses the file when the folder is swapped back right after it was opened',
      async () => {
        const { root, project } = setup()
        const secret = secretFolder(root)
        const pdfs = path.join(project, 'pdfs')
        swapAfterCheck(project, () => {
          fs.renameSync(pdfs, `${pdfs}-old`)
          fs.symlinkSync(secret, pdfs, 'dir')
        })
        const open = fsp.open.bind(fsp)
        vi.spyOn(fsp, 'open').mockImplementation(async (...args) => {
          const handle = await open(...(args as Parameters<typeof open>))
          try {
            fs.rmSync(pdfs)
          } catch {
            // On Windows, the directory may be locked by an open handle.
          }
          fs.renameSync(`${pdfs}-old`, pdfs)
          return handle
        })
        await expect(readProjectFile(project, 'pdfs/a.pdf')).rejects.toThrow(
          /inside the project folder/,
        )
      },
    )
  })

  // macOS and Windows cannot say where an opened file is. Linux pretends the same here, so the
  // check that those systems use runs on every system.
  describe('without the system telling where the opened file is', () => {
    function hideOpenedPath() {
      const readlink = fsp.readlink.bind(fsp)
      vi.spyOn(fsp, 'readlink').mockImplementation(async (...args) => {
        if (String(args[0]).startsWith('/proc/self/fd/')) throw new Error('no /proc here')
        return readlink(...(args as Parameters<typeof readlink>))
      })
    }

    it('still reads files inside, also through a link inside', async () => {
      const { project } = setup()
      fs.symlinkSync(path.join(project, 'pdfs', 'a.pdf'), path.join(project, 'inside.pdf'))
      hideOpenedPath()
      expect([...(await readProjectFile(project, 'pdfs/a.pdf'))]).toEqual([0, 255, 37, 80])
      expect(await readProjectFile(project, 'inside.pdf')).toHaveLength(4)
    })

    it('still refuses a folder that became a link to a folder outside', async () => {
      const { root, project } = setup()
      const secret = path.join(root, 'secret')
      fs.mkdirSync(secret)
      fs.writeFileSync(path.join(secret, 'a.pdf'), 'private')
      const pdfs = path.join(project, 'pdfs')
      const target = fs.realpathSync.native(path.join(pdfs, 'a.pdf'))
      const realpath = fsp.realpath.bind(fsp)
      let done = false
      vi.spyOn(fsp, 'realpath').mockImplementation(async (...args) => {
        const resolved = await realpath(...(args as Parameters<typeof realpath>))
        if (!done && resolved === target) {
          done = true
          fs.renameSync(pdfs, `${pdfs}-old`)
          fs.symlinkSync(secret, pdfs, 'dir')
        }
        return resolved
      })
      hideOpenedPath()
      await expect(readProjectFile(project, 'pdfs/a.pdf')).rejects.toThrow(
        /inside the project folder/,
      )
    })
  })

  it.skipIf(process.platform === 'win32')(
    'refuses a named pipe at once instead of waiting for a writer',
    async () => {
      const { project } = setup()
      execFileSync('mkfifo', [path.join(project, 'pipe')])
      await expect(readProjectFile(project, 'pipe')).rejects.toThrow(/pipe is not a file/)
    },
    5000,
  )
})
