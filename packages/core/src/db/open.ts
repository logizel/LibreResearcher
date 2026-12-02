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

const DATABASE = 'project.sqlite'

/**
 * Whether the folder holds a project: a database with a project row. Changes nothing in the folder.
 * Throws if there is a database file that cannot be read.
 */
export function hasProject(dir: string): boolean {
  const file = path.join(dir, DATABASE)
  if (!fs.existsSync(file)) return false
  let sqlite: Database.Database | undefined
  try {
    // With a -wal file present, only a read-only connection leaves it as it is. Without one, only a
    // normal connection removes its temporary files again.
    sqlite = new Database(file, { readonly: fs.existsSync(`${file}-wal`), fileMustExist: true })
    const table = sqlite
      .prepare("select 1 from sqlite_master where type = 'table' and name = 'core_project'")
      .get()
    // Only `1`: an older project's table may lack columns that this version knows.
    return table !== undefined && sqlite.prepare('select 1 from core_project').get() !== undefined
  } catch (e) {
    throw new Error(`Cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    sqlite?.close()
  }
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

  const sqlite = new Database(path.join(dir, DATABASE))
  try {
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('foreign_keys = ON')
    // Wait for another connection to finish writing instead of failing at once.
    sqlite.pragma('busy_timeout = 5000')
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
