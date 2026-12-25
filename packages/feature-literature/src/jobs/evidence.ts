import { createHash } from 'node:crypto'
import {
  type EvidenceCell,
  type JobHandler,
  type Paper,
  PaperIdSchema,
  type Passage,
} from '@libre/contracts'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import {
  checkCells,
  EVIDENCE_PASSAGE_CHARS,
  EVIDENCE_PASSAGES,
  evidencePassages,
  evidencePrompt,
  QUESTIONS,
} from '../agents/evidence'
import { SCREENING_BATCH_CHARS, screeningBatches } from '../agents/screening'
import { getPaper, listStoredPapers } from '../db/papers'
import { ensureAbstractPassage, listPassages, passageVectors } from '../db/passages'
import { reviewScope } from '../db/plans'
import { listEvidence, suggestEvidence } from '../db/screening'
import { createTransformersEmbedder, type Embedder } from '../processing/embed'
import { ScreeningAnswerSchema, toScreeningOutput } from './screen'

export const EvidenceInputSchema = z.object({
  /** The papers to fill. Leave it out for every included paper that has no cells yet. */
  paperIds: z.array(PaperIdSchema).optional(),
})
export type EvidenceInput = z.infer<typeof EvidenceInputSchema>

export interface EvidenceDeps {
  /** Tests pass a fake embedder, so they never download a model. */
  embedder?: Embedder
}

interface EvidenceCheckpoint {
  done: string[]
}

/** What the model may answer: the evidence half of the screening answer. */
export const EvidenceAnswerSchema = ScreeningAnswerSchema.pick({ evidence: true })

/** Batches that may fail in a row before the job gives up, as the model is likely down. */
const MAX_FAILURES_IN_ROW = 4

const isCancel = (e: unknown, signal: AbortSignal) =>
  signal.aborted || (e instanceof Error && e.name === 'AbortError')

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The vectors of the reader's questions, or null when the local model cannot load. */
async function questionVectors(
  embedder: Embedder,
  signal: AbortSignal,
): Promise<Float32Array[] | null> {
  try {
    return await embedder.embed(
      QUESTIONS.map((q) => q.text),
      { signal },
    )
  } catch {
    signal.throwIfAborted()
    // The passages are then chosen by their words alone.
    return null
  }
}

/**
 * Fill the evidence table for included papers, from the whole text of each one. A paper without PDF text gets its abstract as a
 * passage first, so it can be cited. Cells are saved as suggestions, batch by batch, so the table
 * fills while the job runs; the researcher confirms them on the Evidence screen. A cell the
 * researcher already confirmed is never replaced.
 */
export function createEvidenceJob(deps: EvidenceDeps = {}): JobHandler<EvidenceInput> {
  return {
    type: 'literature.evidence',
    input: EvidenceInputSchema,
    // A free model needs one to four minutes for each batch, and a review has dozens of them.
    limits: { maxSteps: 1000, maxMs: 6 * 60 * 60_000 },

    async run(ctx, input) {
      const checkpoint = ctx.getCheckpoint<EvidenceCheckpoint>() ?? { done: [] }
      const done = new Set(checkpoint.done)
      const existing = listEvidence(ctx.db)
      // Cells suggested while screening rest on the abstract, and have no quote. Their papers still
      // have to be read. A paper with a cell the researcher confirmed is left alone.
      const filled = new Set(
        existing.filter((c) => c.confirmed || c.quote !== undefined).map((cell) => cell.paperId),
      )
      const confirmed = new Set(
        existing.filter((cell) => cell.confirmed).map((cell) => `${cell.paperId}:${cell.column}`),
      )

      const papers: Paper[] = input.paperIds
        ? input.paperIds.map((id) => getPaper(ctx.db, id)).filter((p): p is Paper => p !== null)
        : listStoredPapers(ctx.db, { included: true }).filter((p) => !filled.has(p.id))
      const todo = papers.filter((paper) => !done.has(paper.id))
      if (todo.length === 0) return { papers: 0, cells: 0 }

      const [model] = ctx.models.forAgent('screening')
      if (!model) throw new Error('No screening model is assigned')

      // Papers with no text yet get their abstract as a passage.
      const embedder = deps.embedder ?? createTransformersEmbedder({ dataDir: ctx.dataDir })
      const passages = new Map<string, Passage[]>()
      const questions = await questionVectors(embedder, ctx.signal)
      let index = 0
      for (const paper of todo) {
        ctx.signal.throwIfAborted()
        index++
        let list = listPassages(ctx.db, paper.id)
        if (list.length === 0 && paper.abstract) {
          ctx.progress('Reading the abstracts of papers without a PDF', {
            done: index - 1,
            total: todo.length,
          })
          list = await ensureAbstractPassage({ db: ctx.db, signal: ctx.signal }, paper, embedder)
        }
        passages.set(
          paper.id,
          evidencePassages(
            list.filter((p) => !p.hiddenTextFlag),
            questions ? { questions, passages: passageVectors(ctx.db, paper.id) } : undefined,
          ),
        )
      }

      const readable = todo.filter((paper) => (passages.get(paper.id) ?? []).length > 0)
      const unreadable = todo.length - readable.length
      const queue = screeningBatches(
        readable,
        passages,
        SCREENING_BATCH_CHARS,
        EVIDENCE_PASSAGES,
        EVIDENCE_PASSAGE_CHARS,
      )
      const total = readable.length
      const scope = reviewScope(ctx.db)
      let cells = 0
      let dropped = 0
      let failuresInRow = 0
      const prompts: string[] = []

      while (queue.length > 0) {
        const batch = queue.shift() as Paper[]
        ctx.progress(`Filling the evidence table for ${total} papers`, {
          done: readable.filter((p) => done.has(p.id)).length,
          total,
        })
        const prompt = evidencePrompt(batch, passages, scope)
        let answer: z.infer<typeof EvidenceAnswerSchema> | undefined
        try {
          const result = await generateText({
            model: model.model,
            prompt,
            output: Output.object({ schema: EvidenceAnswerSchema }),
            abortSignal: ctx.signal,
          })
          answer = result.output ?? undefined
          if (!answer) throw new Error('The model returned no answer')
        } catch (e) {
          if (isCancel(e, ctx.signal)) throw e
          failuresInRow++
          if (failuresInRow >= MAX_FAILURES_IN_ROW) throw e
          if (batch.length > 1) {
            const half = Math.ceil(batch.length / 2)
            queue.unshift(batch.slice(0, half), batch.slice(half))
            ctx.progress(
              `The model could not answer ${batch.length} papers at once (${messageOf(e)}); trying smaller groups`,
            )
          } else {
            for (const paper of batch) done.add(paper.id)
            ctx.progress(`No evidence for ${(batch[0] as Paper).title} (${messageOf(e)})`)
          }
          ctx.step()
          continue
        }
        failuresInRow = 0
        ctx.step()

        const ids = new Set(batch.map((paper) => paper.id))
        const written = toScreeningOutput({ decisions: [], evidence: answer.evidence }).evidence
        const asked = written.filter(
          (c) => ids.has(c.paperId) && !confirmed.has(`${c.paperId}:${c.column}`),
        )
        // Only passages the model was shown count, and their words are checked, not trusted.
        const found: EvidenceCell[] = checkCells(
          asked,
          batch.flatMap((paper) => passages.get(paper.id) ?? []),
        )
        dropped += asked.length - found.length
        suggestEvidence(ctx.db, found)
        cells += found.length
        prompts.push(prompt)
        for (const paper of batch) done.add(paper.id)
        ctx.checkpoint({ done: [...done] } satisfies EvidenceCheckpoint)
        ctx.dataChanged('evidence')
      }

      if (dropped > 0) {
        ctx.progress(
          `${dropped} suggested cells were left out: their quote or their number is not in the paper.`,
        )
      }
      if (unreadable > 0) {
        ctx.progress(
          `${unreadable} papers have no PDF text and no abstract, so they have no evidence.`,
        )
      }
      ctx.dataChanged('evidence')
      ctx.audit({
        actor: 'agent',
        action: 'evidence.generated',
        model: model.ref,
        promptHash: createHash('sha256').update(prompts.join('\n')).digest('hex'),
        detail: { papers: total, cells, dropped, withoutText: unreadable },
      })
      return { papers: total, cells }
    },
  }
}
