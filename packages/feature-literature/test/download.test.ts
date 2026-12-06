import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { savePapers } from '../src/db/papers'
import { downloadPdf } from '../src/processing/download'
import { setup } from './setup'

const pdf = () => new Response(new TextEncoder().encode('%PDF-1.4\nhello'), { status: 200 })

describe('downloadPdf', () => {
  it('tries arXiv first and stores the PDF', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [
      { arxivId: '2401.00001', title: 'T', year: 2024, authors: [], sources: ['arxiv'] },
    ])
    const fetch = vi.fn(async (_input: URL | RequestInfo) => pdf())
    const result = await downloadPdf(
      { db: project.db, projectDir: project.dir, secret: () => null, settings: {}, fetch },
      paper,
    )
    expect(fetch.mock.calls[0][0]).toContain('arxiv.org/pdf/2401.00001')
    expect(result.path).toBe(path.join('pdfs', `${paper.id}.pdf`))
    expect(
      project.sqlite.prepare('select pdf_status from lit_papers where id = ?').get(paper.id),
    ).toEqual({ pdf_status: 'ok' })
  })

  it('rejects an HTML page and marks the paper failed', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [
      {
        doi: '10.1/x',
        title: 'T',
        year: 2024,
        authors: [],
        sources: ['crossref'],
        oaPdfUrl: 'https://x/p.pdf',
      },
    ])
    const fetch = vi.fn(
      async (_input: URL | RequestInfo) => new Response('<html>login</html>', { status: 200 }),
    )
    const result = await downloadPdf(
      { db: project.db, projectDir: project.dir, secret: () => null, settings: {}, fetch },
      paper,
    )
    expect(result.path).toBeNull()
    expect(result.reason).toMatch(/not a PDF/i)
    expect(
      project.sqlite.prepare('select pdf_status from lit_papers where id = ?').get(paper.id),
    ).toEqual({ pdf_status: 'failed' })
  })

  it('uses Unpaywall for a DOI when an email is set', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [
      { doi: '10.1/x', title: 'T', year: 2024, authors: [], sources: ['crossref'] },
    ])
    const fetch = vi.fn(async (input: URL | RequestInfo) =>
      String(input).includes('unpaywall')
        ? new Response(JSON.stringify({ best_oa_location: { url_for_pdf: 'https://x/p.pdf' } }))
        : pdf(),
    )
    const result = await downloadPdf(
      {
        db: project.db,
        projectDir: project.dir,
        secret: () => null,
        settings: { unpaywallEmail: 'me@example.com' },
        fetch,
      },
      paper,
    )
    expect(result.path).not.toBeNull()
    expect(fetch.mock.calls.some(([url]) => String(url) === 'https://x/p.pdf')).toBe(true)
  })

  it('keeps an existing PDF without a request', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [
      { doi: '10.1/x', title: 'T', year: 2024, authors: [], sources: ['crossref'] },
    ])
    project.sqlite
      .prepare("update lit_papers set pdf_path = ?, pdf_status = 'ok' where id = ?")
      .run(`pdfs/${paper.id}.pdf`, paper.id)
    fs.mkdirSync(path.join(project.dir, 'pdfs'), { recursive: true })
    fs.writeFileSync(path.join(project.dir, 'pdfs', `${paper.id}.pdf`), '%PDF-1.4\n')
    const fetch = vi.fn()
    const result = await downloadPdf(
      { db: project.db, projectDir: project.dir, secret: () => null, settings: {}, fetch },
      paper,
    )
    expect(result.path).toBe(`pdfs/${paper.id}.pdf`)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps an existing PDF without a request', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [
      { arxivId: '2401.00002', title: 'T', year: 2024, authors: [], sources: ['arxiv'] },
    ])
    project.sqlite
      .prepare("update lit_papers set pdf_path = ?, pdf_status = 'ok' where id = ?")
      .run(`pdfs/${paper.id}.pdf`, paper.id)
    fs.mkdirSync(path.join(project.dir, 'pdfs'), { recursive: true })
    fs.writeFileSync(path.join(project.dir, 'pdfs', `${paper.id}.pdf`), '%PDF-1.4\n')
    const fetch = vi.fn()
    const result = await downloadPdf(
      { db: project.db, projectDir: project.dir, secret: () => null, settings: {}, fetch },
      paper,
    )
    expect(result.path).toBe(`pdfs/${paper.id}.pdf`)
    expect(fetch).not.toHaveBeenCalled()
  })
})
