import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ModelRegistry } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import {
  coreMigrationsFolder,
  createBaseContext,
  createJobRunner,
  createModelRegistry,
  createQueryRunner,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
} from '@libre/core'
import { afterEach } from 'vitest'
import { migrationsFolder } from '../src/migrations'
import { ideasModule } from '../src/worker'

const tmpDirs: string[] = []
const projects: ProjectHandle[] = []

afterEach(() => {
  for (const p of projects.splice(0)) {
    try {
      p.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
  }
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

/** A new project in a temporary folder, with this module's jobs and queries ready to run. */
export function setup(opts: { models?: ModelRegistry } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-ideas-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [
    { id: 'core', migrationsFolder: coreMigrationsFolder },
    { id: ideasModule.id, migrationsFolder },
  ])
  projects.push(project)
  const events: RunnerEvent[] = []
  const models =
    opts.models ??
    createModelRegistry({
      settings: { providers: [], assignments: [] },
      getKey: () => null,
      fake: true,
    })
  const shared = {
    project,
    modules: [ideasModule],
    ports: createFakePorts(),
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
