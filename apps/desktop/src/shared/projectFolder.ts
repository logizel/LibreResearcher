import fs from 'node:fs'
import path from 'node:path'
import { hasProject } from '@libre/core'

/**
 * Refuses a folder that cannot work. Checked before the open project is closed, so that picking a
 * wrong folder does not interrupt a running job. A project whose creation was cut short does not
 * count as a project: it can be created again.
 */
export function checkProjectFolder(channel: 'project:open' | 'project:create', dir: string): void {
  if (!path.isAbsolute(dir)) throw new Error('The project folder must be a full path.')
  const found = hasProject(dir)
  if (channel === 'project:open' && !found) throw new Error(`There is no project in ${dir}.`)
  if (channel === 'project:create' && found) {
    throw new Error(`There is already a project in ${dir}. Open it instead.`)
  }
}

/** A folder name made from a project name, such as `RAG for low-resource languages`. */
function folderName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
  return cleaned || 'Project'
}

const isEmptyDir = (dir: string) => fs.readdirSync(dir).length === 0

/**
 * Where a new project goes. A researcher often picks a folder such as Downloads that holds other
 * files: the project then gets its own folder inside it, named after the project, so its database
 * and PDFs do not mix with them. An empty folder, a missing one, or an unfinished project is used
 * as it is.
 */
export function projectDirFor(dir: string, name: string): string {
  if (!path.isAbsolute(dir) || !fs.existsSync(dir)) return dir
  if (!fs.statSync(dir).isDirectory() || isEmptyDir(dir) || isProjectFolder(dir)) return dir
  const base = path.join(dir, folderName(name))
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? base : `${base} ${n}`
    if (!fs.existsSync(candidate) || isEmptyDir(candidate)) return candidate
  }
  return dir
}

/** Holds a project, finished or not. */
function isProjectFolder(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'project.sqlite'))
}
