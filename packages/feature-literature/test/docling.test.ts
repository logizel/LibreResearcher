import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractWithDocling, parseDoclingJson } from '../src/processing/docling'

const json = fs.readFileSync(path.join(import.meta.dirname, 'fixtures/docling.json'), 'utf8')

describe('parseDoclingJson', () => {
  it('maps texts and tables with page and converted bbox', () => {
    const passages = parseDoclingJson(json)
    const paragraph = passages.find((p) => p.text.includes('Graph'))
    expect(paragraph).toMatchObject({
      page: 1,
      section: 'Methods',
      kind: 'text',
      hidden: false,
      bbox: [72, 92, 500, 112],
    })
    const table = passages.find((p) => p.kind === 'table')
    expect(table?.text).toContain('Dataset')
    expect(table?.text).toContain('Cora | 0.9')
  })
})

describe('extractWithDocling', () => {
  it('uses the injected runner and parses its JSON', async () => {
    const passages = await extractWithDocling(
      '/tmp/sample.pdf',
      { projectDir: '/tmp/project', dataDir: '/tmp/data' },
      { run: async () => json },
    )
    expect(passages.find((p) => p.text.includes('Graph'))?.section).toBe('Methods')
  })
})
