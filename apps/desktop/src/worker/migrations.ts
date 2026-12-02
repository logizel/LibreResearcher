import path from 'node:path'
import type { ModuleId } from '@libre/contracts'

export type MigrationResolver = (id: ModuleId | 'core') => string

/**
 * Where each module's SQL migrations are. The packages' own `migrationsFolder` exports cannot be
 * used: they are based on `import.meta.url`, which points elsewhere once the worker is bundled.
 */
export function createMigrationResolver(opts: {
  packaged: boolean
  resourcesPath: string
  packagesDir: string
  /** The test module's migrations, for tests only. */
  testMigrations?: string
}): MigrationResolver {
  return (id) => {
    if (id === 'test') {
      if (opts.packaged || !opts.testMigrations)
        throw new Error('The test module is for tests only')
      return opts.testMigrations
    }
    return opts.packaged
      ? path.join(opts.resourcesPath, 'migrations', id)
      : path.join(opts.packagesDir, id === 'core' ? 'core' : `feature-${id}`, 'drizzle')
  }
}
