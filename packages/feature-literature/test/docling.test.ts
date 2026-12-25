import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  type DoclingTools,
  doclingArgs,
  extractWithDocling,
  installDocling,
  parseDoclingJson,
} from '../src/processing/docling'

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

describe('page furniture and figures', () => {
  it('drops running heads and the labels inside figures, and keeps captions', () => {
    const item = (label: string, text: string, parent = '#/body') => ({
      label,
      text,
      parent: { $ref: parent },
      prov: [{ page_no: 1 }],
    })
    const passages = parseDoclingJson(
      JSON.stringify({
        texts: [
          item('page_header', 'arXiv:2609.10657v1'),
          item('text', '0.2', '#/pictures/0'),
          item('caption', 'Figure 1: Grokking on modular addition.', '#/pictures/0'),
          item('text', 'We train for 5000 steps.'),
          item('page_footer', '1'),
        ],
      }),
    )
    expect(passages.map((p) => p.text)).toEqual([
      'Figure 1: Grokking on modular addition.',
      'We train for 5000 steps.',
    ])
  })
})

describe('installDocling', () => {
  it('pins the parts that must match, and downloads the models once', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-docling-'))
    const installs: { specs: readonly string[]; before?: string }[] = []
    const runs: string[][] = []
    const tools: DoclingTools = {
      installPythonPackages: async (specs, opts) => {
        installs.push({ specs, before: opts.before })
      },
      runPython: async (args) => {
        runs.push([...args])
        return { code: 0, stdout: '', stderr: '' } as Awaited<ReturnType<DoclingTools['runPython']>>
      },
    }
    await installDocling({ dataDir }, 'linux', tools)
    await installDocling({ dataDir }, 'linux', tools)
    expect(installs[1]?.before).toBe('2025-02-10')
    // A computer with the broken install has docling==2.15.0 already: the others make it run again.
    expect(installs[1]?.specs).toContain('docling-core==2.18.0')
    expect(runs).toHaveLength(1)
    expect(runs[0]?.join(' ')).toContain('download_models_hf')
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
})

describe('extractWithDocling', () => {
  it('calls the program that Docling really has', () => {
    expect(doclingArgs('/a.pdf', '/out', false).slice(0, 3)).toEqual([
      '-m',
      'docling.cli.main',
      '/a.pdf',
    ])
  })

  it('reads a PDF without text once more, as a scan', async () => {
    const asked: boolean[] = []
    const page = (text: string) => JSON.stringify({ texts: text ? [{ label: 'text', text }] : [] })
    const passages = await extractWithDocling(
      '/tmp/scan.pdf',
      { projectDir: '/tmp/project', dataDir: '/tmp/data' },
      {
        run: async (_pdf, _out, _ctx, ocr) => {
          asked.push(ocr)
          return page(ocr ? 'The text on the picture.' : '')
        },
      },
    )
    expect(asked).toEqual([false, true])
    expect(passages[0]?.text).toBe('The text on the picture.')
  })

  it('uses the injected runner and parses its JSON', async () => {
    const passages = await extractWithDocling(
      '/tmp/sample.pdf',
      { projectDir: '/tmp/project', dataDir: '/tmp/data' },
      { run: async () => json },
    )
    expect(passages.find((p) => p.text.includes('Graph'))?.section).toBe('Methods')
  })
})

// Installs the real Docling (about 1 GB) and reads a real PDF, so it runs only when asked:
//   LR_DOCLING_REAL=/a/paper.pdf LR_DOCLING_DATA=/a/folder pnpm test packages/feature-literature/test/docling.test.ts
describe.runIf(process.env.LR_DOCLING_REAL)('real Docling', () => {
  it(
    'installs, and reads a paper with its sections',
    async () => {
      const project = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-docling-real-'))
      const dataDir = process.env.LR_DOCLING_DATA ?? path.join(project, 'data')
      const ctx = { projectDir: project, dataDir, progress: (m: string) => console.log(m) }
      await installDocling(ctx)
      const started = Date.now()
      const passages = await extractWithDocling(process.env.LR_DOCLING_REAL ?? '', ctx)
      console.log(`${passages.length} passages in ${Math.round((Date.now() - started) / 1000)} s`)
      expect(passages.some((p) => /introduction/i.test(p.section ?? ''))).toBe(true)
      expect(new Set(passages.map((p) => p.page)).size).toBeGreaterThan(3)
      fs.rmSync(project, { recursive: true, force: true })
    },
    30 * 60_000,
  )
})
