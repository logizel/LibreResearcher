import fs from 'node:fs'
import path from 'node:path'
import type { ModuleId } from '@libre/contracts'
import Database from 'better-sqlite3'
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3'
import * as sqliteVec from 'sqlite-vec'
import { coreMigrationsFolder, migrateModule } from './migrate'

export interface ProjectHandle {
  dir: string
  sqlite: Database.Database
  db: BetterSQLite3Database
  close(): void
}

export interface ModuleMigrations {
  id: ModuleId | 'core'
  migrationsFolder: string
}

/** In a packaged app the sqlite-vec file is unpacked beside `app.asar`; SQLite cannot read inside it. */
export function unpackedPath(file: string): string {
  return file.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
}

/**
 * Opens (creating if needed) the project in `dir`: `project.sqlite`, `pdfs/` and `experiments/`.
 * Migrates `core` first, then each module in the given order. The `core` entry says where core's
 * migrations are; without one, this package's own folder is used (wrong once core is bundled). If any
 * migration fails the database is closed and a `ModuleMigrationError` naming the module is thrown.
 */
export function openProject(dir: string, modules: ModuleMigrations[]): ProjectHandle {
  fs.mkdirSync(path.join(dir, 'pdfs'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'experiments'), { recursive: true })

  const sqlite = new Database(path.join(dir, 'project.sqlite'))
  try {
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('foreign_keys = ON')
    sqlite.loadExtension(unpackedPath(sqliteVec.getLoadablePath()))

    const db = drizzle(sqlite)
    const core = modules.find((m) => m.id === 'core')
    migrateModule(db, 'core', core?.migrationsFolder ?? coreMigrationsFolder)
    for (const m of modules) if (m !== core) migrateModule(db, m.id, m.migrationsFolder)

    return { dir, sqlite, db, close: () => sqlite.close() }
  } catch (e) {
    sqlite.close()
    throw e
  }
}
