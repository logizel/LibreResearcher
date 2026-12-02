import path from 'node:path'
import type { AppSettings, BaseContext, ModelRegistry, SecretId } from '@libre/contracts'
import type { ProjectHandle } from './db/open'

/** What the app gives to worker code besides the project and the models. */
export interface AppHost {
  dataDir: string
  settings(): AppSettings
  secret(id: SecretId): string | null
}

/** For tests: no settings, no source keys, and a data folder inside the project. */
export function emptyHost(project: ProjectHandle): AppHost {
  return { dataDir: path.join(project.dir, 'data'), settings: () => ({}), secret: () => null }
}

/** The part of the context that jobs, queries and `providePorts` have in common. */
export function createBaseContext(opts: {
  project: ProjectHandle
  models: ModelRegistry
  host?: AppHost
}): BaseContext {
  const { project, models } = opts
  const host = opts.host ?? emptyHost(project)
  return {
    db: project.db,
    models,
    projectDir: project.dir,
    dataDir: host.dataDir,
    get settings() {
      return host.settings()
    },
    secret: (id) => host.secret(id),
  }
}
