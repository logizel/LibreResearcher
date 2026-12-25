import fsp from 'node:fs/promises'
import path from 'node:path'
import { type JobHandler, type PaperId, PaperIdSchema, type ProgressData } from '@libre/contracts'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { getStoredPaper, listPapersToProcess, type StoredPaper } from '../db/papers'
import { ensureAbstractPassage, replacePassages } from '../db/passages'
import { lit_Papers } from '../db/schema'
import { dropStaleEvidence } from '../db/screening'
import { type DoclingContext, extractWithDocling, installDocling } from '../processing/docling'
import {
  type DownloadContext,
  type DownloadResult,
  downloadPdf,
  safeReason,
} from '../processing/download'
import { createTransformersEmbedder, type Embedder } from '../processing/embed'
import { coversHiddenText, type HiddenText } from '../processing/hidden'
import { joinShortPassages } from '../processing/join'
import { extractPdf, hiddenText } from '../processing/pdfjs'
import type { ExtractedText } from '../processing/types'

export const ProcessInputSchema = z.object({
  paperIds: z.array(PaperIdSchema).optional(),
  limit: z.number().int().positive().optional(),
})
export type ProcessInput = z.infer<typeof ProcessInputSchema>

export interface ProcessDeps {
  download?(ctx: DownloadContext, paper: StoredPaper): Promise<DownloadResult>
  /** Installs Docling before the first paper. Tests replace it so they never install Python. */
  installDocling?(ctx: Pick<DoclingContext, 'dataDir' | 'signal' | 'progress'>): Promise<void>
  extractDocling?(pdfPath: string, ctx: DoclingContext): Promise<ExtractedText[]>
  extractPdfjs?(data: Uint8Array, opts: { signal?: AbortSignal }): Promise<ExtractedText[]>
  hiddenText?(data: Uint8Array, opts: { signal?: AbortSignal }): Promise<HiddenText[]>
  embedder?: Embedder
}

interface ProcessCheckpoint {
  done: string[]
  /** The papers this run reads, chosen once, so a resumed run reads the same papers. */
  paperIds?: string[]
  /** Papers that the basic reader read, and why, for the last message. */
  basic?: Record<string, string>
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Marks a paper failed and keeps why, so the paper list can say it (M2 finding 3). */
function markFailed(ctx: { db: DownloadContext['db'] }, paperId: PaperId, reason: string): void {
  ctx.db
    .update(lit_Papers)
    .set({ pdfStatus: 'failed', pdfError: safeReason(reason), updatedAt: Date.now() })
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
    // Two hours: the first run on a computer also installs Docling (M2 finding 9). Each paper has
    // its own Docling limit, so one slow paper cannot use it up.
    limits: { maxSteps: 500, maxMs: 2 * 60 * 60_000 },

    async run(ctx, input) {
      const checkpoint = ctx.getCheckpoint<ProcessCheckpoint>() ?? { done: [] }
      const done = new Set(checkpoint.done)
      // Without ids the run picks its papers once. A run that resumes (after a restart or an
      // approval) reads the same papers, not the next ones the query would pick now.
      const ids =
        input.paperIds ??
        checkpoint.paperIds ??
        listPapersToProcess(ctx.db, input.limit ?? 10).map((paper) => paper.id)
      const paperIds = ids as PaperId[]
      const papers = paperIds
        .map((id) => getStoredPaper(ctx.db, id))
        .filter((paper): paper is StoredPaper => paper !== null)
      const basic: Record<string, string> = { ...checkpoint.basic }
      const save = () => ctx.checkpoint({ done: [...done], paperIds, basic })
      if (!checkpoint.paperIds && !input.paperIds) save()

      const stats = { papers: 0, passages: 0, failed: 0 }
      const failures: { paperId: PaperId; reason: string }[] = []
      const fail = (paperId: PaperId, reason: string) => {
        stats.failed++
        failures.push({ paperId, reason: safeReason(reason) })
        markFailed(ctx, paperId, reason)
      }

      // Docling installs once, before the first paper, so the install is not part of any paper's
      // own time limit. A failed install leaves every paper to PDF.js.
      let noDocling: string | null = null
      if (papers.some((paper) => !done.has(paper.id))) {
        try {
          // A test that brings its own Docling needs no install.
          const install =
            deps.installDocling ?? (deps.extractDocling ? async () => {} : installDocling)
          await install({
            dataDir: ctx.dataDir,
            signal: ctx.signal,
            progress: (message) => ctx.progress(message),
          })
        } catch (e) {
          ctx.signal.throwIfAborted()
          noDocling = safeReason(messageOf(e))
          ctx.audit({
            actor: 'system',
            action: 'process.docling_unavailable',
            model: null,
            promptHash: null,
            detail: { reason: noDocling },
          })
        }
      }

      let index = 0
      for (const paper of papers) {
        index++
        if (done.has(paper.id)) continue
        ctx.signal.throwIfAborted()
        ctx.progress(`Processing ${paper.title}`, {
          paper: { id: paper.id, title: paper.title },
          done: index - 1,
          total: papers.length,
        } satisfies ProgressData)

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
        const embedder = deps.embedder ?? createTransformersEmbedder({ dataDir: ctx.dataDir })
        if (!result.path) {
          fail(paper.id, result.reason ?? 'No free PDF was found')
          // Without a PDF the abstract is still citable, so the evidence table can use it.
          try {
            const stored = await ensureAbstractPassage(
              { db: ctx.db, signal: ctx.signal },
              paper,
              embedder,
            )
            stats.passages += stored.length
          } catch (e) {
            ctx.signal.throwIfAborted()
            ctx.progress(`Could not store the abstract of ${paper.title}: ${messageOf(e)}`)
          }
          done.add(paper.id)
          save()
          continue
        }

        try {
          const bytes = await fsp.readFile(path.join(ctx.projectDir, result.path))
          let fallback = noDocling
          let extracted: ExtractedText[] | null = null
          if (fallback === null) {
            try {
              extracted = await readWithDocling(deps, result.path, ctx, bytes)
            } catch (e) {
              ctx.signal.throwIfAborted()
              fallback = safeReason(messageOf(e))
            }
          }
          if (!extracted) {
            const extract = deps.extractPdfjs ?? extractPdf
            extracted = await extract(bytes, { signal: ctx.signal })
          }
          if (fallback !== null) basic[paper.id] = fallback
          const passages = await replacePassages(
            { db: ctx.db, signal: ctx.signal },
            paper.id,
            joinShortPassages(extracted),
            embedder,
          )
          // Cells that cited the old passages, such as the abstract, now point at nothing.
          dropStaleEvidence(ctx.db, paper.id)
          ctx.db
            .update(lit_Papers)
            .set({
              pdfStatus: 'ok',
              pdfError: null,
              pdfFallback: fallback,
              updatedAt: Date.now(),
            })
            .where(eq(lit_Papers.id, paper.id))
            .run()
          stats.papers++
          stats.passages += passages.length
        } catch (e) {
          ctx.signal.throwIfAborted()
          fail(paper.id, messageOf(e))
        }

        done.add(paper.id)
        save()
        ctx.step()
      }

      const byBasic = Object.values(basic)
      if (byBasic.length > 0) {
        ctx.progress(
          `${byBasic.length} of ${papers.length} papers were read with the basic reader, which loses tables, headings and formulas. Docling said: ${mostCommon(byBasic)}`,
          { done: papers.length, total: papers.length } satisfies ProgressData,
        )
      }
      ctx.dataChanged('papers')
      ctx.audit({
        actor: 'system',
        action: 'process.done',
        model: null,
        promptHash: null,
        // Only the reasons of this run, which are short and hold no address.
        detail: {
          ...stats,
          failures: failures.slice(0, 50),
          basicReader: byBasic.length,
          ...(byBasic.length > 0 ? { basicReaderReason: mostCommon(byBasic) } : {}),
        },
      })
      return stats
    },
  }
}

/**
 * Docling's text, with each passage that holds hidden text marked. Only those passages are hidden,
 * not their whole page (M2 finding 8). Throws when Docling or the hidden check fails, or Docling
 * takes too long: the caller falls back to PDF.js and says why.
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
): Promise<ExtractedText[]> {
  const extract = deps.extractDocling ?? extractWithDocling
  const extracted = await extract(path.join(ctx.projectDir, pdfPath), {
    projectDir: ctx.projectDir,
    dataDir: ctx.dataDir,
    signal: ctx.signal,
    progress: (message) => ctx.progress(message),
  })
  const hidden = await (deps.hiddenText ?? hiddenText)(bytes, { signal: ctx.signal })
  return extracted.map((passage) =>
    coversHiddenText(passage, hidden) ? { ...passage, hidden: true } : passage,
  )
}

/** The reason that most papers share. */
export function mostCommon(reasons: string[]): string {
  const counts = new Map<string, number>()
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}
