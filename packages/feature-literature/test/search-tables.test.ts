import { newId, type PaperId, type PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { lit_Passages } from '../src/db/schema'
import { setup } from './setup'

const vector = () => {
  const v = new Float32Array(384)
  v[0] = 1
  return Buffer.from(v.buffer)
}

describe('search tables', () => {
  it('keeps FTS rows in sync with passages', () => {
    const { project } = setup()
    const id = newId('pas') as PassageId
    project.db
      .insert(lit_Passages)
      .values({
        id,
        paperId: 'pap_00000000-0000-4000-8000-000000000001' as PaperId,
        text: 'Graph neural networks',
        page: 1,
        bbox: null,
        kind: 'text',
        hiddenTextFlag: false,
        createdAt: 1,
      })
      .run()
    const hits = project.sqlite
      .prepare("select passage_id from lit_passages_fts where lit_passages_fts match 'graph'")
      .all()
    expect(hits).toEqual([{ passage_id: id }])
    project.sqlite.prepare('delete from lit_passages where id = ?').run(id)
    expect(project.sqlite.prepare('select count(*) c from lit_passages_fts').get()).toEqual({
      c: 0,
    })
  })

  it('stores and searches 384-dimension vectors', () => {
    const { project } = setup()
    const rowid = Number(
      project.sqlite.prepare('insert into lit_passage_vec(embedding) values (?)').run(vector())
        .lastInsertRowid,
    )
    const hits = project.sqlite
      .prepare(
        'select rowid, distance from lit_passage_vec where embedding match ? order by distance limit 1',
      )
      .all(vector())
    expect(hits[0]).toMatchObject({ rowid, distance: 0 })
    project.sqlite.prepare('delete from lit_passage_vec where rowid = ?').run(rowid)
  })
})
