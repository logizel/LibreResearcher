import fs from 'node:fs'
import path from 'node:path'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { proseCheck } from '../src/checks/prose'
import { docText } from '../src/doc'
import { copyFigures } from '../src/export/figures'
import { setup } from './setup'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const run = fixtures.runs[0]
const score = Object.values(run?.metrics ?? {})[0] as number
const models = { forAgent: () => [] }

const table = (rows: string[][], runIds: string[]) => ({
  type: 'doc',
  content: [{ type: 'tableBlock', attrs: { caption: 'Scores', rows, runIds } }],
})
const check = (doc: unknown) =>
  proseCheck({
    sections: [{ title: 'Results', doc }],
    models,
    accepted: new Map(),
    runs: async (ids) => fixtures.runs.filter((r) => ids.includes(r.id)),
  })
/** What is wrong with the table itself, apart from its caption that no model has read. */
const tableIssues = async (doc: unknown) =>
  (await check(doc)).open?.filter((o) => /table/i.test(o.text) && /trace/.test(o.text)) ?? []

describe('tables', () => {
  it('trace every number to the runs they name', async () => {
    const rows = [
      ['Run', 'bleu'],
      ['Run 3', String(score)],
    ]
    expect(await tableIssues(table(rows, [run?.id as string]))).toEqual([])
    expect(await tableIssues(table(rows, []))).toHaveLength(1)
    const invented = await tableIssues(table([...rows, ['Ours', '99.9']], [run?.id as string]))
    expect(invented[0]?.text).toContain('99.9')
  })

  it('count as text, so the similarity and venue checks read them', () => {
    expect(docText(table([['Run', 'Best of all']], []))).toBe('Scores\nRun Best of all')
  })
})

describe('figures', () => {
  it('are stored in the project, shown again, and copied next to the exported paper', async () => {
    const { queries, dir } = setup()
    const added = (await queries.call('writing', 'figures.add', { bytes: PNG })) as { file: string }
    expect(added.file).toMatch(/^figures\/[0-9a-f]{16}\.png$/)
    expect(fs.existsSync(path.join(dir, added.file))).toBe(true)
    const back = (await queries.call('writing', 'figures.get', { file: added.file })) as {
      bytes: Uint8Array
    }
    expect([...back.bytes]).toEqual([...PNG])

    const out = path.join(dir, 'exports', 'x')
    fs.mkdirSync(out, { recursive: true })
    const doc = {
      type: 'doc',
      content: [{ type: 'figureBlock', attrs: { file: added.file, caption: 'A' } }],
    }
    await copyFigures(dir, out, [doc])
    expect(fs.existsSync(path.join(out, added.file))).toBe(true)
  })

  it('take only PNG and JPEG images, and only files of the figures folder', async () => {
    const { queries, dir } = setup()
    const svg = new TextEncoder().encode('<svg onload="x"/>')
    await expect(queries.call('writing', 'figures.add', { bytes: svg })).rejects.toThrow(/PNG or/)
    await expect(
      queries.call('writing', 'figures.get', { file: '../project.db' }),
    ).rejects.toThrow()
    const doc = { type: 'figureBlock', attrs: { file: '../../secret.png', caption: '' } }
    await expect(copyFigures(dir, dir, [doc])).rejects.toThrow(/figure/)
  })
})
