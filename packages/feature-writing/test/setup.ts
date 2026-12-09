import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FeatureModule, ModelRegistry, Ports } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import {
  type AppHost,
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
import { writingModule } from '../src/worker'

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
  opts: {
    models?: ModelRegistry
    ports?: Partial<Ports>
    host?: Partial<AppHost>
    /** Replaces the module's jobs of the same type, such as one built with test deps. */
    jobs?: FeatureModule['jobs']
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-writing-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [
    { id: 'core', migrationsFolder: coreMigrationsFolder },
    { id: writingModule.id, migrationsFolder },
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
  const host: AppHost = {
    dataDir: path.join(dir, 'data'),
    settings: () => ({}),
    secret: () => null,
    ...opts.host,
  }
  const replaced = new Set((opts.jobs ?? []).map((j) => j.type))
  const module: FeatureModule = {
    ...writingModule,
    jobs: [...writingModule.jobs.filter((j) => !replaced.has(j.type)), ...(opts.jobs ?? [])],
  }
  const ports: Ports = { ...createFakePorts(), ...opts.ports }
  const shared = {
    project,
    modules: [module],
    ports,
    models,
    host,
    emit: (e: RunnerEvent) => void events.push(e),
  }
  return {
    project,
    events,
    runner: createJobRunner({ ...shared, sleep: async () => {} }),
    queries: createQueryRunner(shared),
    context: createBaseContext({ project, models, host }),
    ports,
    dir,
  }
}
