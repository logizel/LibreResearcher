import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { coreProject, openProject } from '@libre/core'
import { afterEach, describe, expect, it } from 'vitest'
import { checkProjectFolder, projectDirFor } from '../src/shared/projectFolder'

const tmpDirs: string[] = []
afterEach(() => {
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
const row = { id: 'prj', name: 'n', topic: '', venue: '', yearFrom: 1, yearTo: 2, createdAt: 3 }
function folder(content: 'nothing' | 'unfinished' | 'project'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre folder ü-'))
  tmpDirs.push(dir)
  if (content === 'nothing') return dir
  const handle = openProject(dir, [])
  if (content === 'project') handle.db.insert(coreProject).values(row).run()
  try {
    handle.close()
  } catch {
    // On Windows, closing a SQLite database can throw if WAL file locks
    // are still held. Swallow the error and let the temp dir cleanup
    // handle the rest.
  }
  return dir
}

describe('checkProjectFolder', () => {
  it('opening needs a finished project in the folder', () => {
    expect(() => checkProjectFolder('project:open', folder('project'))).not.toThrow()
    expect(() => checkProjectFolder('project:open', folder('nothing'))).toThrow(/no project/)
    expect(() => checkProjectFolder('project:open', folder('unfinished'))).toThrow(/no project/)
    expect(() => checkProjectFolder('project:open', '/does/not/exist')).toThrow(/no project/)
  })

  it('creating works in an empty folder or on an unfinished project, never on a finished one', () => {
    expect(() => checkProjectFolder('project:create', folder('nothing'))).not.toThrow()
    expect(() => checkProjectFolder('project:create', folder('unfinished'))).not.toThrow()
    expect(() => checkProjectFolder('project:create', folder('project'))).toThrow(/already/)
  })

  it('needs a full path', () => {
    expect(() => checkProjectFolder('project:create', 'relative')).toThrow(/full path/)
    expect(() => checkProjectFolder('project:open', 'relative')).toThrow(/full path/)
  })
})

describe('projectDirFor', () => {
  it('uses an empty folder or a project folder as it is', () => {
    const empty = folder('nothing')
    expect(projectDirFor(empty, 'RAG study')).toBe(empty)
    const project = folder('project')
    expect(projectDirFor(project, 'RAG study')).toBe(project)
  })

  it('makes a subfolder named after the project inside a busy folder', () => {
    const busy = folder('nothing')
    fs.writeFileSync(path.join(busy, 'holiday.jpg'), '')
    expect(projectDirFor(busy, 'RAG: low/resource?')).toBe(path.join(busy, 'RAG low resource'))
    fs.mkdirSync(path.join(busy, 'RAG low resource'))
    fs.writeFileSync(path.join(busy, 'RAG low resource', 'notes.txt'), '')
    expect(projectDirFor(busy, 'RAG: low/resource?')).toBe(path.join(busy, 'RAG low resource 2'))
  })
})
