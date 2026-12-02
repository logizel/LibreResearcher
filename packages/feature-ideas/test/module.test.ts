import { describe, expect, it } from 'vitest'
import { ideasUI } from '../src/renderer'
import { ideasModule } from '../src/worker'
import { setup } from './setup'

// These checks say "contains", so adding a job, a table or a screen does not change them.
describe('ideas module', () => {
  it('identifies itself and its tables', () => {
    expect(ideasModule).toMatchObject({ id: 'ideas', tablePrefix: 'idea_' })
    expect(ideasUI.id).toBe('ideas')
  })

  it('keeps its migrations in its own tracking table', () => {
    const { project } = setup()
    const tables = project.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .pluck()
      .all() as string[]
    expect(tables).toContain('__drizzle_migrations_ideas')
    const own = tables.filter((t) => !t.startsWith('core_') && !/^(__|sqlite_)/.test(t))
    expect(own.filter((t) => !t.startsWith(ideasModule.tablePrefix))).toEqual([])
  })

  it('provides the ideas ports', () => {
    const provided = ideasModule.providePorts?.(setup().context) ?? {}
    expect(Object.keys(provided)).toEqual(expect.arrayContaining(['ideas']))
  })

  it('exposes a nav entry and a route', () => {
    expect(ideasUI.nav).toContainEqual({ label: 'Ideas', path: '/ideas' })
    expect(ideasUI.routes.map((r) => r.path)).toContain('/ideas')
  })
})
