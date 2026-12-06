import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { extractPdf } from '../src/processing/pdfjs'

// The app runs jobs in Electron's utility process, where `process.type` is 'utility'. PDF.js then
// thinks it runs in a browser and asks for a worker file. Tests run as plain Node, so this file sets
// `process.type` the way the app has it, before PDF.js loads. It is a file of its own, so no other
// test has loaded PDF.js in this worker yet.

const sample = () =>
  new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/sample.pdf')))

const proc = process as { type?: string }
const before = Object.getOwnPropertyDescriptor(process, 'type')

beforeAll(() => {
  Object.defineProperty(process, 'type', { value: 'utility', configurable: true, writable: true })
})

afterAll(() => {
  if (before) Object.defineProperty(process, 'type', before)
  else delete proc.type
})

describe('extractPdf in the app worker', () => {
  it('reads text and flags hidden text', async () => {
    expect(proc.type).toBe('utility')
    const passages = await extractPdf(sample())
    expect(passages.find((p) => p.text.includes('Visible text'))).toMatchObject({ hidden: false })
    expect(passages.find((p) => p.text.includes('Hidden instruction'))).toMatchObject({
      hidden: true,
    })
  })
})
