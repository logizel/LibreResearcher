import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { fixtures } from '@libre/contracts/testing'
import { runProgram } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { manuscriptHash, savePaper, saveVenue } from '../src/db/manuscript'
import { wr_Exports, wr_FinalChecks } from '../src/db/schema'
import { writeSection } from '../src/db/sections'
import { docFromBlocks } from '../src/doc'
import { ensureCsl, ensurePandoc, ensureTypst, type ToolOptions } from '../src/export/tools'
import { createExportJob } from '../src/jobs/export'
import { VENUE_PRESETS, type VenueProfile } from '../src/venues'
import { setup } from './setup'

// Opt-in: LR_EXPORT_REAL=1 pnpm test packages/feature-writing/test/export.real.test.ts
// Downloads Pandoc, Typst and a citation style (about 60 MB). LR_EXPORT_REAL=/a/folder keeps them
// in that folder for the next run.

const real = process.env.LR_EXPORT_REAL

/** A real 1 by 1 PNG. Typst reads the whole file, so its checksums must be right. */
function png(): Uint8Array {
  const crc = (b: Buffer) => {
    let c = 0xffffffff
    for (const byte of b) {
      c ^= byte
      for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return (c ^ 0xffffffff) >>> 0
  }
  const u32 = (n: number) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    return Buffer.concat([u32(data.length), body, u32(crc(body))])
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([u32(1), u32(1), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(Buffer.from([0, 40, 90, 160]))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

describe.skipIf(!real)('export with the real Pandoc and Typst', () => {
  it('writes Word, LaTeX and PDF of a paper with a table, a figure, a source and a theorem', async () => {
    const kept = real !== '1'
    const dataDir = kept ? (real as string) : fs.mkdtempSync(path.join(os.tmpdir(), 'lr-tools-'))
    const inTools =
      <A extends unknown[], R>(f: (...args: [...A, ToolOptions]) => R) =>
      (...args: [...A, ToolOptions]) =>
        f(...(args.slice(0, -1) as unknown as A), { ...(args.at(-1) as ToolOptions), dataDir })
    try {
      const job = createExportJob({
        ensurePandoc: inTools<[], Promise<string>>(ensurePandoc),
        ensureTypst: inTools<[], Promise<string>>(ensureTypst),
        ensureCsl: inTools(ensureCsl),
      })
      const { runner, project, queries, dir } = setup({ jobs: [job] })
      const db = project.db
      saveVenue(db, { ...(VENUE_PRESETS.generic as VenueProfile), doubleBlind: false })
      savePaper(db, { title: 'From $5 to $9', authors: ['Ada Lovelace', 'Alan Turing'] })
      const { file } = (await queries.call('writing', 'figures.add', { bytes: png() })) as {
        file: string
      }
      const claim = {
        id: 'clm_00000000-0000-4000-8000-000000000001' as never,
        text: 'Prior work relies on self-attention.',
        passageIds: [fixtures.passages[0]?.id as never],
        runIds: [],
        proofIds: [fixtures.proofs[0]?.id as never],
      }
      const doc = docFromBlocks([
        { kind: 'text', text: 'It costs $5 or $9, mail @ada, x^2.' },
        { ...claim, kind: 'claim', claimId: claim.id },
      ])
      const rows = [
        ['Run', 'a|b'],
        ['Run 1', '0.5'],
      ]
      doc.content?.push(
        { type: 'tableBlock', attrs: { caption: 'Scores of every run', rows, runIds: [] } },
        { type: 'figureBlock', attrs: { file, caption: 'One pixel' } },
      )
      writeSection(db, { title: 'Introduction', order: 1, doc, claims: [claim] })
      db.insert(wr_FinalChecks)
        .values({
          id: 'checks',
          ok: true,
          results: [],
          manuscriptHash: manuscriptHash(db),
          createdAt: 1,
        })
        .run()

      runner.enqueue('writing', 'writing.export', { formats: ['docx', 'latex', 'pdf'] })
      await runner.tick()
      const [approval] = runner.listApprovals('pending')
      runner.respond(approval?.id as never, { decision: 'approved' })
      await runner.tick()
      expect(runner.list()[0]?.error ?? null).toBeNull()

      const exported = db.select().from(wr_Exports).all()
      const out = (format: string, name: string) =>
        path.join(dir, exported.find((e) => e.format === format)?.folder as string, name)
      const pdf = fs.readFileSync(out('pdf', 'paper.pdf'))
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(pdf.includes('/Subtype /Image') || pdf.includes('/Subtype/Image')).toBe(true)
      const tex = fs.readFileSync(out('latex', 'paper.tex'), 'utf8')
      expect(tex).toContain('From \\$5 to \\$9')
      expect(tex).toContain('\\citep{vaswani2017attention}')
      expect(tex).toContain('\\caption{Scores of every run}')
      expect(tex).toContain(file)
      // Lean's own signs reach the paper unchanged.
      expect(tex).toContain('theorem add_zero_right (n : ℕ) : n + 0 = n')

      const pandoc = await ensurePandoc({ dataDir })
      const docx = await runProgram(pandoc, [out('docx', 'paper.docx'), '-t', 'markdown'])
      expect(docx.stdout).toContain('Scores of every run')
      expect(docx.stdout).toMatch(/!\[One pixel\]/)
      expect(docx.stdout).toContain('theorem add_zero_right (n : ℕ) : n + 0 = n')
      expect(docx.stdout).toContain('Attention Is All You Need')
    } finally {
      if (!kept) fs.rmSync(dataDir, { recursive: true, force: true })
    }
  }, 600_000)
})
