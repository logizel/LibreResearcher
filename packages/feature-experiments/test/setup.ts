import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AgentId, FeatureModule, ModelRegistry } from '@libre/contracts'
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
  UnassignedAgentError,
} from '@libre/core'
import { afterEach } from 'vitest'
import { migrationsFolder } from '../src/migrations'
import { experimentsModule } from '../src/worker'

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
export function setup(
  opts: { module?: FeatureModule; fakeScript?: string[]; unassigned?: AgentId } = {},
) {
  const module = opts.module ?? experimentsModule
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-experiments-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [
    { id: 'core', migrationsFolder: coreMigrationsFolder },
    { id: module.id, migrationsFolder },
  ])
  projects.push(project)
  const events: RunnerEvent[] = []
  const registry = createModelRegistry({
    settings: { providers: [], assignments: [] },
    getKey: () => null,
    fake: true,
    fakeScript: opts.fakeScript,
  })
  const models: ModelRegistry = {
    ...registry,
    forAgent: (id) => {
      if (id === opts.unassigned) throw new UnassignedAgentError(id)
      return registry.forAgent(id)
    },
  }
  const shared = {
    project,
    modules: [module],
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
