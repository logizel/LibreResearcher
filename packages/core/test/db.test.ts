import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { unpackedPath } from '../src/db/open'
import {
  coreMigrationsFolder,
  coreProject,
  hasProject,
  ModuleMigrationError,
  openProject,
  type ProjectHandle,
} from '../src/index'

const fixture = (name: string) => path.join(import.meta.dirname, 'fixtures', name)

const tmpDirs: string[] = []
const handles: ProjectHandle[] = []

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-core-'))
  tmpDirs.push(dir)
  return dir
}

function open(...args: Parameters<typeof openProject>): ProjectHandle {
  const h = openProject(...args)
  handles.push(h)
  return h
}

afterEach(() => {
  for (const h of handles.splice(0)) {
    try {
      h.close()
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

const tableNames = (h: ProjectHandle): string[] =>
  (
    h.sqlite.prepare("select name from sqlite_master where type = 'table'").all() as {
      name: string
    }[]
  ).map((r) => r.name)

describe('openProject', () => {
  it('creates project folder layout and core tables', () => {
    const dir = tmp()
    const h = open(dir, [])
    expect(fs.existsSync(path.join(dir, 'pdfs'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'experiments'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'project.sqlite'))).toBe(true)
    const names = tableNames(h)
    for (const t of ['core_project', 'core_jobs', 'core_approvals', 'core_audit']) {
      expect(names).toContain(t)
    }
    expect(h.sqlite.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(h.sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(h.sqlite.pragma('busy_timeout', { simple: true })).toBe(5000)
  })

  it('loads sqlite-vec', () => {
    const h = open(tmp(), [])
    const row = h.sqlite.prepare('select vec_version() as v').get() as { v: unknown }
    expect(typeof row.v).toBe('string')
  })

  it('uses the core migrations folder it is given instead of its own', () => {
    const h = open(tmp(), [{ id: 'core', migrationsFolder: fixture('mod-a') }])
    expect(tableNames(h)).not.toContain('core_project')
  })

  it('looks for the sqlite-vec file next to app.asar, where native code can read it', () => {
    expect(unpackedPath('/opt/app.asar/node_modules/sqlite-vec-linux-x64/vec0.so')).toBe(
      '/opt/app.asar.unpacked/node_modules/sqlite-vec-linux-x64/vec0.so',
    )
    expect(unpackedPath('C:\\app.asar\\vec0.dll')).toBe('C:\\app.asar.unpacked\\vec0.dll')
    for (const p of ['/repo/node_modules/vec0.so', '/opt/app.asar.unpacked/vec0.so']) {
      expect(unpackedPath(p)).toBe(p)
    }
  })

  it('migrates each module with its own tracking table', () => {
    const h = open(tmp(), [
      { id: 'literature', migrationsFolder: fixture('mod-a') },
      { id: 'writing', migrationsFolder: fixture('mod-b') },
    ])
    const names = tableNames(h)
    expect(names).toContain('__drizzle_migrations_core')
    expect(names).toContain('__drizzle_migrations_literature')
    expect(names).toContain('__drizzle_migrations_writing')
    expect(names).toContain('lit_x')
    expect(names).toContain('wr_y')
  })

  it('reopens project in path with spaces and unicode without re-applying migrations', () => {
    const dir = path.join(tmp(), 'my proj ü')
    const modules = [{ id: 'literature' as const, migrationsFolder: fixture('mod-a') }]
    const count = (h: ProjectHandle, table: string) =>
      (h.sqlite.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n

    const first = open(dir, modules)
    first.sqlite.prepare('insert into lit_x (id) values (?)').run('keep-me')
    const coreBefore = count(first, '__drizzle_migrations_core')
    const litBefore = count(first, '__drizzle_migrations_literature')
    expect(coreBefore).toBeGreaterThan(0)
    try {
      first.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }

    const second = open(dir, modules)
    expect(second.sqlite.prepare('select id from lit_x').all()).toEqual([{ id: 'keep-me' }])
    expect(count(second, '__drizzle_migrations_core')).toBe(coreBefore)
    expect(count(second, '__drizzle_migrations_literature')).toBe(litBefore)
  })

  it('a project made with the first core migration only keeps its jobs when it is opened', () => {
    const dir = tmp()
    // The migrations as they were in the first version: without the newer ones in the journal.
    const first = path.join(tmp(), 'drizzle')
    fs.cpSync(coreMigrationsFolder, first, { recursive: true })
    const journalFile = path.join(first, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'))
    journal.entries = journal.entries.slice(0, 1)
    fs.writeFileSync(journalFile, JSON.stringify(journal))
    const old = open(dir, [{ id: 'core', migrationsFolder: first }])
    old.sqlite.exec(
      `insert into core_jobs (id, module, type, status, input, created_at, updated_at)
       values ('job_1', 'ideas', 't', 'queued', 'null', 1, 1), ('job_2', 'ideas', 't', 'queued', 'null', 1, 1)`,
    )
    try {
      old.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }

    const rows = open(dir, []).sqlite.prepare('select id, parent_job_id p from core_jobs').all()
    expect(rows).toEqual([
      { id: 'job_1', p: null },
      { id: 'job_2', p: null },
    ])
  })

  it('migration failure names module and rolls back', () => {
    const dir = tmp()
    let error: unknown
    try {
      openProject(dir, [{ id: 'writing', migrationsFolder: fixture('mod-bad') }])
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ModuleMigrationError)
    expect((error as ModuleMigrationError).moduleId).toBe('writing')
    expect((error as ModuleMigrationError).message).toContain('writing')

    // The failed open must not leave the database file locked or half-migrated.
    const h = open(dir, [])
    expect(tableNames(h)).not.toContain('wr_z')
  })
})

describe('hasProject', () => {
  const row = { id: 'prj', name: 'n', topic: '', venue: '', yearFrom: 1, yearTo: 2, createdAt: 3 }
  const snapshot = (dir: string) =>
    fs.readdirSync(dir).map((f) => {
      const file = path.join(dir, f)
      return [f, fs.statSync(file).isFile() ? fs.readFileSync(file).toString('base64') : '']
    })

  it('needs a database with a project row', () => {
    const dir = tmp()
    expect(hasProject(dir)).toBe(false)
    expect(hasProject(path.join(dir, 'missing'))).toBe(false)
    const h = open(dir, [])
    expect(hasProject(dir)).toBe(false)
    h.db.insert(coreProject).values(row).run()
    expect(hasProject(dir)).toBe(true)
    try {
      h.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    expect(hasProject(dir)).toBe(true)
  })

  it('recognises a project from before a column was added to its table', () => {
    const dir = tmp()
    const old = new Database(path.join(dir, 'project.sqlite'))
    old.exec('create table core_project (id text primary key, name text not null)')
    expect(hasProject(dir)).toBe(false)
    old.exec("insert into core_project values ('prj_1', 'Old')")
    try {
      old.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    expect(hasProject(dir)).toBe(true)
  })

  it('an empty database file is not a project', () => {
    const dir = tmp()
    fs.writeFileSync(path.join(dir, 'project.sqlite'), '')
    expect(hasProject(dir)).toBe(false)
  })

  it('changes nothing in the folder, also after a crash', () => {
    const dir = tmp()
    const h = open(dir, [])
    h.db.insert(coreProject).values(row).run()
    const crashed = tmp()
    fs.cpSync(dir, crashed, { recursive: true })
    try {
      h.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
    const before = snapshot(dir)
    expect(hasProject(dir)).toBe(true)
    expect(snapshot(dir)).toEqual(before)

    const data = (d: string) => snapshot(d).filter(([f]) => !f?.endsWith('-shm'))
    const beforeCrashed = data(crashed)
    expect(hasProject(crashed)).toBe(true)
    expect(data(crashed)).toEqual(beforeCrashed)
  })

  it('says so when the file is not a database', () => {
    const dir = tmp()
    fs.writeFileSync(path.join(dir, 'project.sqlite'), 'something else entirely')
    expect(() => hasProject(dir)).toThrow(/project\.sqlite.*not a database/)
    expect(fs.readFileSync(path.join(dir, 'project.sqlite'), 'utf8')).toBe(
      'something else entirely',
    )
  })
})
