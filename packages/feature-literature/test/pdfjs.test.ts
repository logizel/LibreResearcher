import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractPdf } from '../src/processing/pdfjs'

const sample = () =>
  new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/sample.pdf')))

describe('extractPdf', () => {
  it('returns page, text and a bbox, and flags the white text', async () => {
    const passages = await extractPdf(sample())
    const visible = passages.find((p) => p.text.includes('Visible text'))
    const hidden = passages.find((p) => p.text.includes('Hidden instruction'))
    expect(visible).toMatchObject({ page: 1, hidden: false, kind: 'text' })
    expect(visible?.bbox.every((n) => Number.isFinite(n))).toBe(true)
    expect(hidden?.hidden).toBe(true)
  })
})
