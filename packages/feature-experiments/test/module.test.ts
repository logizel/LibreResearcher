import { describe, expect, it } from 'vitest'
import { experimentsUI } from '../src/renderer'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

// These checks say "contains", so adding a job, a table or a screen does not change them.
describe('experiments module', () => {
  it('identifies itself and its tables', () => {
    expect(experimentsModule).toMatchObject({ id: 'experiments', tablePrefix: 'exp_' })
    expect(experimentsUI.id).toBe('experiments')
  })

  it('keeps its migrations in its own tracking table', () => {
    const { project } = setup()
    const tables = project.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .pluck()
      .all() as string[]
    expect(tables).toContain('__drizzle_migrations_experiments')
    const own = tables.filter((t) => !t.startsWith('core_') && !/^(__|sqlite_)/.test(t))
    expect(own.filter((t) => !t.startsWith(experimentsModule.tablePrefix))).toEqual([])
  })

  it('provides the experiments ports', () => {
    const provided = experimentsModule.providePorts?.(setup().context) ?? {}
    expect(Object.keys(provided)).toEqual(expect.arrayContaining(['runs']))
  })

  it('exposes a nav entry and a route', () => {
    expect(experimentsUI.nav).toContainEqual({ label: 'Experiments', path: '/experiments' })
    expect(experimentsUI.routes.map((r) => r.path)).toContain('/experiments')
  })
})
