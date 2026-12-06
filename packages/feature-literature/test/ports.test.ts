import { describe, expect, it } from 'vitest'
import { savePapers, setPaperIncluded } from '../src/db/papers'
import { createPorts } from '../src/ports'
import type { SourcePaper } from '../src/sources/types'
import { setup } from './setup'

const source = (doi: string, title: string): SourcePaper => ({
  doi,
  title,
  year: 2023,
  authors: ['Ada Lovelace'],
  sources: ['openalex'],
})

describe('literature ports', () => {
  it('serves papers without source ids and filters on the included flag', async () => {
    const { project, context } = setup()
    const saved = savePapers({ db: project.db }, [
      source('10.1/a', 'Paper A'),
      source('10.1/b', 'Paper B'),
    ])
    setPaperIncluded(project.db, saved[0].id, true)

    const ports = createPorts(context)

    expect(await ports.papers?.listPapers()).toHaveLength(2)
    expect(await ports.papers?.listPapers({ included: true })).toEqual([
      expect.objectContaining({ id: saved[0].id }),
    ])
    const paper = await ports.papers?.getPaper(saved[1].id)
    expect(paper).toMatchObject({ id: saved[1].id, title: 'Paper B' })
    expect(paper).not.toHaveProperty('sourceIds')
    expect(typeof ports.search?.searchPapers).toBe('function')
  })
})
