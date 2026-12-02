import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { unpackedPath } from '../src/db/open'
import { ModuleMigrationError, openProject, type ProjectHandle } from '../src/index'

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
  for (const h of handles.splice(0)) if (h.sqlite.open) h.close()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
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
    first.close()

    const second = open(dir, modules)
    expect(second.sqlite.prepare('select id from lit_x').all()).toEqual([{ id: 'keep-me' }])
    expect(count(second, '__drizzle_migrations_core')).toBe(coreBefore)
    expect(count(second, '__drizzle_migrations_literature')).toBe(litBefore)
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
