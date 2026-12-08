import { createHash } from 'node:crypto'
import {
  type EvidenceCell,
  type JobHandler,
  type PaperId,
  PaperIdSchema,
  type PassageId,
  type ProgressData,
  type ScreeningOutput,
  ScreeningOutputSchema,
} from '@libre/contracts'
import { describeModelError, retryOnBadShape, waitOnRateLimit } from '@libre/core'
import { generateText, Output } from 'ai'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { z } from 'zod'
import {
  EvidenceAnswerSchema,
  evidencePassages,
  evidencePrompt,
  toEvidenceCells,
} from '../agents/evidence'
import { getStoredPaper, listPapersNeedingEvidence, type StoredPaper } from '../db/papers'
import { getPassage, listPassages } from '../db/passages'
import { replaceEvidence } from '../db/screening'
import { safeReason } from '../processing/download'
import { type ProcessDeps, readPdfs } from './process'

export const ExtractInputSchema = z.object({
  /** Papers to extract from. Left out: every included paper without confirmed evidence. */
  paperIds: z.array(PaperIdSchema).optional(),
})
export type ExtractInput = z.infer<typeof ExtractInputSchema>

/** The most relevant papers handled per run; the rest wait for the next run. */
export const EXTRACT_PER_RUN = 30

/** Papers that may fail in a row before the job gives up, as the model is likely down. */
const MAX_FAILURES_IN_ROW = 4

interface ExtractDraft {
  /** Every paper of this run. Their unconfirmed cells are replaced when the researcher answers. */
  paperIds: PaperId[]
  evidence: EvidenceCell[]
  noPdf: number
  failed: number
}

interface ExtractCheckpoint {
  /** The papers the first run chose, so a re-run works on the same ones. */
  paperIds?: PaperId[]
  /** Papers whose PDF reading is finished, failed or not. */
  read?: string[]
  /** Papers answered so far, while the draft is not finished. */
  partial?: {
    done: string[]
    evidence: EvidenceCell[]
    noPdf: string[]
    failed: string[]
    /** Kept across retries, so a model that is down fails the job instead of every paper. */
    failuresInRow?: number
  }
  draft?: ExtractDraft
  approved?: boolean
}

export interface ExtractResult {
  papers: number
  evidence: number
  /** Papers with no readable PDF, so nothing to cite. */
  noPdf: number
  /** Papers the model could not answer. */
  failed: number
}

const isCancel = (e: unknown, signal: AbortSignal) =>
  signal.aborted || (e instanceof Error && e.name === 'AbortError')

/** Why a call failed, in words that never quote the model and hold no address. */
const messageOf = (e: unknown) =>
  safeReason(describeModelError(e) ?? (e instanceof Error ? e.message : String(e)))

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

const needsReading = (paper: StoredPaper) =>
  paper.pdfStatus === null || paper.pdfStatus === undefined || paper.pdfStatus === 'pending'

/**
 * Keep only cells of this run's papers that cite a visible passage of the same paper. Used on the
 * researcher's edited answer, which may hold anything.
 */
function cleanEdited(
  db: BetterSQLite3Database,
  paperIds: readonly PaperId[],
  cells: EvidenceCell[],
): EvidenceCell[] {
  const papers = new Set<string>(paperIds)
  const filled = new Set<string>()
  return cells.flatMap((cell) => {
    const value = cell.value.trim()
    const key = `${cell.paperId}|${cell.column}`
    if (!papers.has(cell.paperId) || !value || filled.has(key)) return []
    const passage = getPassage(db, cell.passageId)
    if (!passage || passage.paperId !== cell.paperId) return []
    filled.add(key)
    return [{ ...cell, value, confirmed: true }]
  })
}

/**
 * Fill the evidence table of included papers: read their PDFs if nobody has yet, then ask the
 * screening agent, one paper per call, for the method, dataset, metric and result, each citing a
 * passage. One approval confirms the cells. Finished work goes into the checkpoint, so a re-run
 * reads no PDF twice and, after the approval, calls no model again.
 */
export function createExtractJob(deps: ProcessDeps = {}): JobHandler<ExtractInput> {
  return {
    type: 'literature.extract',
    input: ExtractInputSchema,
    // Reading PDFs is most of the time: the first run on a computer also installs Docling, and
    // each paper may take up to 5 minutes in Docling. One step per paper read, one per model call.
    limits: { maxSteps: 1000, maxMs: 3 * 60 * 60_000 },

    async run(ctx, input): Promise<ExtractResult> {
      const cp: ExtractCheckpoint = ctx.getCheckpoint<ExtractCheckpoint>() ?? {}
      const save = () => ctx.checkpoint(cp)

      const result = (d: ExtractDraft, evidence: number): ExtractResult => ({
        papers: d.paperIds.length,
        evidence,
        noPdf: d.noPdf,
        failed: d.failed,
      })
      if (cp.approved && cp.draft) return result(cp.draft, cp.draft.evidence.length)

      let draft = cp.draft
      if (!draft) {
        if (!cp.paperIds) {
          const needing = listPapersNeedingEvidence(ctx.db, input.paperIds)
          cp.paperIds = needing.slice(0, EXTRACT_PER_RUN).map((paper) => paper.id)
          const waiting = needing.length - cp.paperIds.length
          if (waiting > 0) {
            ctx.progress(
              `${waiting} less relevant papers wait for the next run of evidence extraction.`,
            )
          }
          save()
        }
        const papers = cp.paperIds
          .map((id) => getStoredPaper(ctx.db, id))
          .filter((paper): paper is StoredPaper => paper !== null)
        if (papers.length === 0) {
          ctx.audit({
            actor: 'system',
            action: 'evidence.empty',
            model: null,
            promptHash: null,
            detail: {},
          })
          return { papers: 0, evidence: 0, noPdf: 0, failed: 0 }
        }

        // 1. Read the PDFs nobody has tried yet. A paper whose PDF failed before stays failed.
        const read = new Set(cp.read ?? [])
        const toRead = papers.filter(needsReading)
        let readStats: Awaited<ReturnType<typeof readPdfs>> | null = null
        if (toRead.some((paper) => !read.has(paper.id))) {
          readStats = await readPdfs(ctx, toRead, deps, {
            done: read,
            onPaperDone: () => {
              cp.read = [...read]
              save()
            },
          })
          ctx.dataChanged('papers')
        }

        // 2. One model call per paper with passages.
        const [screening] = ctx.models.forAgent('screening')
        if (!screening) throw new Error('No screening model is assigned')
        const partial = cp.partial ?? { done: [], evidence: [], noPdf: [], failed: [] }
        const done = new Set(partial.done)
        const prompts: string[] = []
        let failuresInRow = partial.failuresInRow ?? 0
        for (const [index, paper] of papers.entries()) {
          if (done.has(paper.id)) continue
          ctx.signal.throwIfAborted()
          const shown = evidencePassages(listPassages(ctx.db, paper.id))
          if (shown.length === 0) {
            partial.noPdf.push(paper.id)
          } else {
            ctx.progress(`Extracting evidence from ${paper.title}`, {
              paper: { id: paper.id, title: paper.title },
              done: index,
              total: papers.length,
            } satisfies ProgressData)
            const prompt = evidencePrompt(paper, shown)
            try {
              const call = () =>
                generateText({
                  model: screening.model,
                  prompt,
                  output: Output.object({ schema: EvidenceAnswerSchema }),
                  abortSignal: ctx.signal,
                })
              const result = await waitOnRateLimit(
                () => retryOnBadShape(call, { signal: ctx.signal }),
                { signal: ctx.signal },
              )
              if (!result.output) throw new Error('The model returned no answer')
              const ids = new Set<PassageId>(shown.map((passage) => passage.id))
              partial.evidence.push(...toEvidenceCells(result.output, paper, ids))
              prompts.push(prompt)
              failuresInRow = 0
            } catch (e) {
              if (isCancel(e, ctx.signal)) throw e
              failuresInRow++
              if (failuresInRow >= MAX_FAILURES_IN_ROW) {
                cp.partial = { ...partial, failuresInRow }
                save()
                throw e
              }
              partial.failed.push(paper.id)
              ctx.progress(`No evidence from ${paper.title}: ${messageOf(e)}`)
            }
            ctx.step()
          }
          done.add(paper.id)
          partial.done = [...done]
          partial.failuresInRow = failuresInRow
          cp.partial = partial
          save()
        }

        const noPdf = partial.noPdf.length
        const failedPapers = partial.failed.length
        const notes = [
          noPdf > 0
            ? `${noPdf} papers have no readable PDF, so there is nothing to cite. Add their PDF by hand to include them.`
            : '',
          failedPapers > 0
            ? `${failedPapers} papers got no answer from the model; run the extraction again for them.`
            : '',
        ].filter(Boolean)
        if (notes.length > 0) ctx.progress(notes.join(' '))

        draft = {
          paperIds: papers.map((paper) => paper.id),
          evidence: partial.evidence,
          noPdf,
          failed: failedPapers,
        }
        replaceEvidence(ctx.db, draft.paperIds, draft.evidence)
        ctx.dataChanged('evidence')
        ctx.audit({
          actor: 'agent',
          action: 'evidence.generated',
          model: screening.ref,
          promptHash: sha256(prompts.join('\n')),
          detail: {
            papers: papers.length,
            cells: draft.evidence.length,
            noPdf,
            failed: failedPapers,
            ...(readStats
              ? {
                  read: readStats.papers,
                  readFailed: readStats.failed,
                  // Short reasons with no address, as for `process.done`.
                  readFailures: readStats.failures.slice(0, 50),
                }
              : {}),
          },
        })
        cp.draft = draft
        save()
      }

      // Nothing to confirm: no question for the researcher.
      if (draft.evidence.length === 0) return result(draft, 0)

      const payload: ScreeningOutput = { decisions: [], evidence: draft.evidence }
      const outcome = ctx.approval<ScreeningOutput>('evidence', 'screened_papers', payload)
      if (outcome.status === 'rejected') {
        ctx.audit({
          actor: 'researcher',
          action: 'evidence.rejected',
          model: null,
          promptHash: null,
          detail: { reason: outcome.reason ?? null },
        })
        return result(draft, 0)
      }

      let final = draft.evidence.map((cell) => ({ ...cell, confirmed: true }))
      if (outcome.status === 'edited') {
        const edited = ScreeningOutputSchema.safeParse(outcome.value)
        if (!edited.success) {
          throw new Error(`The edited evidence is not valid: ${z.prettifyError(edited.error)}`)
        }
        final = cleanEdited(ctx.db, draft.paperIds, edited.data.evidence)
      }

      replaceEvidence(ctx.db, draft.paperIds, final)
      ctx.dataChanged('evidence')
      ctx.audit({
        actor: 'researcher',
        action: 'evidence.approved',
        model: null,
        promptHash: null,
        detail: { papers: draft.paperIds.length, cells: final.length },
      })
      cp.draft = { ...draft, evidence: final }
      cp.approved = true
      save()
      return result(draft, final.length)
    },
  }
}
