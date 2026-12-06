import { describe, expect, it } from 'vitest'
import { setup } from './setup'

describe('literature tables', () => {
  it('creates every lit_ table and no demo table', () => {
    const { project } = setup()
    const tables = project.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .pluck()
      .all() as string[]
    for (const name of [
      'lit_papers',
      'lit_citations',
      'lit_search_log',
      'lit_plans',
      'lit_passages',
      'lit_screening',
      'lit_evidence',
    ]) {
      expect(tables).toContain(name)
    }
    expect(tables).not.toContain('lit_demo_items')
  })

  it('rejects two papers with the same dedup key', () => {
    const { project } = setup()
    const insert = project.sqlite.prepare(
      `insert into lit_papers
       (id, dedup_key, title, year, authors, sources, source_ids, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const row = ['pap_1', 'doi:10.1/x', 'T', 2024, '[]', '[]', '{}', 1, 1]
    insert.run(...row)
    expect(() => insert.run('pap_2', ...row.slice(1))).toThrow()
  })
})
