import { describe, expect, it } from 'vitest'
import { literatureUI } from '../src/renderer'
import { literatureModule } from '../src/worker'
import { setup } from './setup'

// These checks say "contains", so adding a job, a table or a screen does not change them.
describe('literature module', () => {
  it('identifies itself and its tables', () => {
    expect(literatureModule).toMatchObject({ id: 'literature', tablePrefix: 'lit_' })
    expect(literatureUI.id).toBe('literature')
  })

  it('keeps its migrations in its own tracking table', () => {
    const { project } = setup()
    const tables = project.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .pluck()
      .all() as string[]
    expect(tables).toContain('__drizzle_migrations_literature')
    const own = tables.filter((t) => !t.startsWith('core_') && !/^(__|sqlite_)/.test(t))
    expect(own.filter((t) => !t.startsWith(literatureModule.tablePrefix))).toEqual([])
  })

  it('provides the literature ports', () => {
    const provided = literatureModule.providePorts?.(setup().context) ?? {}
    expect(Object.keys(provided)).toEqual(
      expect.arrayContaining(['embed', 'evidence', 'papers', 'passages', 'search']),
    )
  })

  it('exposes a nav entry and a route', () => {
    expect(literatureUI.nav).toContainEqual({ label: 'Literature', path: '/literature' })
    expect(literatureUI.routes.map((r) => r.path)).toContain('/literature')
  })
})
