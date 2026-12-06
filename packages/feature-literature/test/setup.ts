import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FeatureModule } from '@libre/contracts'
import {
  coreMigrationsFolder,
  createBaseContext,
  createJobRunner,
  createModelRegistry,
  createQueryRunner,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
  wirePorts,
} from '@libre/core'
import { afterEach } from 'vitest'
import { migrationsFolder } from '../src/migrations'
import { literatureModule } from '../src/worker'

const tmpDirs: string[] = []
const projects: ProjectHandle[] = []

afterEach(() => {
  for (const p of projects.splice(0)) p.close()
  for (const d of tmpDirs.splice(0)) {
    try {
      fs.rmSync(d, { recursive: true, force: true })
    } catch {
      // On Windows, SQLite WAL file locks may persist briefly after close().
      // The directory will be cleaned up by the OS temp cleaner.
    }
  }
})

/** A new project in a temporary folder, with this module's jobs and queries ready to run. */
export function setup(opts: { module?: FeatureModule; fakeScript?: string[] } = {}) {
  const module = opts.module ?? literatureModule
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-literature-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [
    { id: 'core', migrationsFolder: coreMigrationsFolder },
    { id: module.id, migrationsFolder },
  ])
  projects.push(project)
  const events: RunnerEvent[] = []
  const models = createModelRegistry({
    settings: { providers: [], assignments: [] },
    getKey: () => null,
    fake: true,
    fakeScript: opts.fakeScript,
  })
  const shared = {
    project,
    modules: [module],
    ports: wirePorts([], { fakes: true }),
    models,
    emit: (e: RunnerEvent) => void events.push(e),
  }
  return {
    project,
    events,
    runner: createJobRunner({ ...shared, sleep: async () => {} }),
    queries: createQueryRunner(shared),
    context: createBaseContext({ project, models }),
  }
}
