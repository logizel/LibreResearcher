import { fileURLToPath } from 'node:url'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'

/** Absolute path of core's own generated migrations. */
export const coreMigrationsFolder: string = fileURLToPath(new URL('../../drizzle', import.meta.url))

export class ModuleMigrationError extends Error {
  readonly moduleId: string
  constructor(moduleId: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    super(`Migration failed for module "${moduleId}": ${reason}`, { cause })
    this.name = 'ModuleMigrationError'
    this.moduleId = moduleId
  }
}

/**
 * Applies one module's pending migrations, tracked in `__drizzle_migrations_<id>` so modules never
 * share a journal. Drizzle's sqlite migrator wraps all of a module's pending migrations in a single
 * BEGIN/COMMIT (ROLLBACK on error), so a failing statement leaves none of its tables behind.
 */
export function migrateModule(
  db: BetterSQLite3Database,
  moduleId: string,
  migrationsFolder: string,
): void {
  try {
    migrate(db, { migrationsFolder, migrationsTable: `__drizzle_migrations_${moduleId}` })
  } catch (e) {
    throw new ModuleMigrationError(moduleId, e)
  }
}
