import fsp from 'node:fs/promises'
import path from 'node:path'
import { type JobHandler, type PaperId, PaperIdSchema } from '@libre/contracts'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { getStoredPaper, listPapersToProcess, type StoredPaper } from '../db/papers'
import { replacePassages } from '../db/passages'
import { lit_Papers } from '../db/schema'
import { type DoclingContext, extractWithDocling } from '../processing/docling'
import { type DownloadContext, type DownloadResult, downloadPdf } from '../processing/download'
import { createTransformersEmbedder, type Embedder } from '../processing/embed'
import { extractPdf, hiddenPages } from '../processing/pdfjs'
import type { ExtractedText } from '../processing/types'

export const ProcessInputSchema = z.object({
  paperIds: z.array(PaperIdSchema).optional(),
  limit: z.number().int().positive().optional(),
})
export type ProcessInput = z.infer<typeof ProcessInputSchema>

export interface ProcessDeps {
  download?(ctx: DownloadContext, paper: StoredPaper): Promise<DownloadResult>
  extractDocling?(pdfPath: string, ctx: DoclingContext): Promise<ExtractedText[]>
  extractPdfjs?(data: Uint8Array, opts: { signal?: AbortSignal }): Promise<ExtractedText[]>
  hiddenPages?(data: Uint8Array, opts: { signal?: AbortSignal }): Promise<Set<number>>
  embedder?: Embedder
}

interface ProcessCheckpoint {
  done: string[]
}

function markFailed(ctx: { db: DownloadContext['db'] }, paperId: PaperId): void {
  ctx.db
    .update(lit_Papers)
    .set({ pdfStatus: 'failed', updatedAt: Date.now() })
    .where(eq(lit_Papers.id, paperId))
    .run()
}

/**
 * Turn papers into citable passages: find a PDF, read it with Docling (PDF.js if Docling fails),
 * flag hidden text, then save and embed the passages. A paper that fails is marked and the job
 * moves on. Finished papers go into the checkpoint, so a re-run does not process them twice.
 */
export function createProcessJob(deps: ProcessDeps = {}): JobHandler<ProcessInput> {
  return {
    type: 'literature.process',
    input: ProcessInputSchema,
    limits: { maxSteps: 500, maxMs: 60 * 60_000 },

    async run(ctx, input) {
      const checkpoint = ctx.getCheckpoint<ProcessCheckpoint>() ?? { done: [] }
      const done = new Set(checkpoint.done)
      const papers = input.paperIds
        ? input.paperIds
            .map((id) => getStoredPaper(ctx.db, id))
            .filter((paper): paper is StoredPaper => paper !== null)
        : listPapersToProcess(ctx.db, input.limit ?? 10)

      const stats = { papers: 0, passages: 0, failed: 0 }

      for (const paper of papers) {
        if (done.has(paper.id)) continue
        ctx.signal.throwIfAborted()
        ctx.progress(`Processing ${paper.title}`)

        const download = deps.download ?? downloadPdf
        const result = await download(
          {
            db: ctx.db,
            projectDir: ctx.projectDir,
            secret: ctx.secret,
            settings: ctx.settings,
            signal: ctx.signal,
            progress: (message) => ctx.progress(message),
          },
          paper,
        )
        if (!result.path) {
          stats.failed++
          markFailed(ctx, paper.id)
          done.add(paper.id)
          ctx.checkpoint({ done: [...done] })
          continue
        }

        try {
          const bytes = await fsp.readFile(path.join(ctx.projectDir, result.path))
          let extracted = await readWithDocling(deps, result.path, ctx, bytes)
          if (!extracted) {
            const extract = deps.extractPdfjs ?? extractPdf
            extracted = await extract(bytes, { signal: ctx.signal })
          }
          const passages = await replacePassages(
            { db: ctx.db, signal: ctx.signal },
            paper.id,
            extracted,
            deps.embedder ?? createTransformersEmbedder({ dataDir: ctx.dataDir }),
          )
          ctx.db
            .update(lit_Papers)
            .set({ pdfStatus: 'ok', updatedAt: Date.now() })
            .where(eq(lit_Papers.id, paper.id))
            .run()
          stats.papers++
          stats.passages += passages.length
        } catch {
          stats.failed++
          markFailed(ctx, paper.id)
        }

        done.add(paper.id)
        ctx.checkpoint({ done: [...done] })
        ctx.step()
      }

      ctx.dataChanged('papers')
      ctx.audit({
        actor: 'system',
        action: 'process.done',
        model: null,
        promptHash: null,
        detail: stats,
      })
      return stats
    },
  }
}

/**
 * Docling's text, with pages that hold hidden text marked. Returns null when Docling or the hidden
 * check fails, so the caller falls back to PDF.js.
 */
async function readWithDocling(
  deps: ProcessDeps,
  pdfPath: string,
  ctx: {
    projectDir: string
    dataDir: string
    signal: AbortSignal
    progress(message: string): void
  },
  bytes: Uint8Array,
): Promise<ExtractedText[] | null> {
  const extract = deps.extractDocling ?? extractWithDocling
  try {
    const extracted = await extract(path.join(ctx.projectDir, pdfPath), {
      projectDir: ctx.projectDir,
      dataDir: ctx.dataDir,
      signal: ctx.signal,
      progress: (message) => ctx.progress(message),
    })
    const pages = await (deps.hiddenPages ?? hiddenPages)(bytes, { signal: ctx.signal })
    return extracted.map((passage) =>
      pages.has(passage.page) ? { ...passage, hidden: true } : passage,
    )
  } catch {
    return null
  }
}
