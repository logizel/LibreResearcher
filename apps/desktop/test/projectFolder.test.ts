import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkProjectFolder } from '../src/shared/projectFolder'

const tmpDirs: string[] = []
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})
function folder(withProject: boolean): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre folder ü-'))
  tmpDirs.push(dir)
  if (withProject) fs.writeFileSync(path.join(dir, 'project.sqlite'), '')
  return dir
}

describe('checkProjectFolder', () => {
  it('opening needs a project in the folder', () => {
    expect(() => checkProjectFolder('project:open', folder(true))).not.toThrow()
    expect(() => checkProjectFolder('project:open', folder(false))).toThrow(/no project/)
    expect(() => checkProjectFolder('project:open', '/does/not/exist')).toThrow(/no project/)
  })

  it('creating needs a folder without one', () => {
    expect(() => checkProjectFolder('project:create', folder(false))).not.toThrow()
    expect(() => checkProjectFolder('project:create', folder(true))).toThrow(/already/)
  })

  it('needs a full path', () => {
    expect(() => checkProjectFolder('project:create', 'relative')).toThrow(/full path/)
    expect(() => checkProjectFolder('project:open', 'relative')).toThrow(/full path/)
  })
})
