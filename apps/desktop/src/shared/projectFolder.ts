import { existsSync } from 'node:fs'
import path from 'node:path'

/**
 * Refuses a folder that cannot work. Checked before the open project is closed, so that picking a
 * wrong folder does not interrupt a running job.
 */
export function checkProjectFolder(channel: 'project:open' | 'project:create', dir: string): void {
  if (!path.isAbsolute(dir)) throw new Error('The project folder must be a full path.')
  const hasProject = existsSync(path.join(dir, 'project.sqlite'))
  if (channel === 'project:open' && !hasProject) throw new Error(`There is no project in ${dir}.`)
  if (channel === 'project:create' && hasProject) {
    throw new Error(`There is already a project in ${dir}. Open it instead.`)
  }
}
