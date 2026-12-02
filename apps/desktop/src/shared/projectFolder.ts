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
