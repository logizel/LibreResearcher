import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { type StoredPaper, savePapers } from '../src/db/papers'
import type { DownloadContext } from '../src/processing/download'
import type { ExtractedText } from '../src/processing/types'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const embedder = {
  dimensions: 384,
  embed: async (texts: string[]) =>
    texts.map((_, i) => {
      const v = new Float32Array(384)
      v[i % 384] = 1
      return v
    }),
}

const extracted: ExtractedText[] = [
  {
    text: 'Graph neural networks',
    page: 1,
    bbox: [0, 0, 100, 20],
    hidden: false,
    kind: 'text',
  },
]

async function download(ctx: DownloadContext, paper: StoredPaper) {
  fs.mkdirSync(path.join(ctx.projectDir, 'pdfs'), { recursive: true })
  fs.writeFileSync(path.join(ctx.projectDir, 'pdfs', `${paper.id}.pdf`), '%PDF-1.4\n')
  return { path: `pdfs/${paper.id}.pdf` }
}

const count = (project: ReturnType<typeof setup>['project'], table: string) =>
  (project.sqlite.prepare(`select count(*) c from ${table}`).get() as { c: number }).c

describe('literature.process', () => {
  it('turns papers into passages, then does nothing on a re-run', async () => {
    const { project, runner, events } = setup({
      module: createLiteratureModule({
        process: {
          download,
          extractDocling: async () => extracted,
          extractPdfjs: async () => {
            throw new Error('PDF.js must not run when Docling works')
          },
          hiddenPages: async () => new Set(),
          embedder,
        },
      }),
    })
    savePapers({ db: project.db }, [
      { doi: '10.1/a', title: 'A', year: 2024, authors: [], sources: ['crossref'] },
      { doi: '10.1/b', title: 'B', year: 2024, authors: [], sources: ['crossref'] },
    ])

    runner.enqueue('literature', 'literature.process', { limit: 10 })
    await runner.tick()

    const job = runner.list().find((j) => j.type === 'literature.process')
    expect(job?.status).toBe('succeeded')
    expect(count(project, 'lit_passages')).toBe(2)
    expect(count(project, 'lit_passages_fts')).toBe(2)
    expect(count(project, 'lit_passage_vec')).toBe(2)
    expect(project.sqlite.prepare('select pdf_status from lit_papers').all()).toEqual([
      { pdf_status: 'ok' },
      { pdf_status: 'ok' },
    ])
    expect(events).toContainEqual({ type: 'data', module: 'literature', topic: 'papers' })

    project.sqlite.prepare("update core_jobs set status = 'queued' where id = ?").run(job?.id)
    await runner.tick()
    expect(count(project, 'lit_passages')).toBe(2)
    expect(count(project, 'lit_passages_fts')).toBe(2)
    expect(count(project, 'lit_passage_vec')).toBe(2)
  })

  it('falls back to PDF.js when Docling fails', async () => {
    const { project, runner } = setup({
      module: createLiteratureModule({
        process: {
          download,
          extractDocling: async () => {
            throw new Error('Docling is not installed')
          },
          extractPdfjs: async () => extracted,
          embedder,
        },
      }),
    })
    savePapers({ db: project.db }, [
      { doi: '10.1/a', title: 'A', year: 2024, authors: [], sources: ['crossref'] },
    ])

    runner.enqueue('literature', 'literature.process', {})
    await runner.tick()

    expect(runner.list().find((j) => j.type === 'literature.process')?.status).toBe('succeeded')
    expect(count(project, 'lit_passages')).toBe(1)
    expect(project.sqlite.prepare('select pdf_status from lit_papers').get()).toEqual({
      pdf_status: 'ok',
    })
  })
})
