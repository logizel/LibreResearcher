import { describe, expect, it } from 'vitest'
import { writingUI } from '../src/renderer'
import { writingModule } from '../src/worker'
import { setup } from './setup'

// These checks say "contains", so adding a job, a table or a screen does not change them.
describe('writing module', () => {
  it('identifies itself and its tables', () => {
    expect(writingModule).toMatchObject({ id: 'writing', tablePrefix: 'wr_' })
    expect(writingUI.id).toBe('writing')
  })

  it('keeps its migrations in its own tracking table', () => {
    const { project } = setup()
    const tables = project.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .pluck()
      .all() as string[]
    expect(tables).toContain('__drizzle_migrations_writing')
    const own = tables.filter((t) => !t.startsWith('core_') && !/^(__|sqlite_)/.test(t))
    expect(own.filter((t) => !t.startsWith(writingModule.tablePrefix))).toEqual([])
  })

  it('exposes a nav entry and a route', () => {
    expect(writingUI.nav).toContainEqual({ label: 'Writing', path: '/writing' })
    expect(writingUI.routes.map((r) => r.path)).toContain('/writing')
  })
})
