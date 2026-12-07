import { createHash } from 'node:crypto'
import {
  type EvidenceCell,
  type JobHandler,
  type Paper,
  PaperIdSchema,
  type Passage,
  PassageIdSchema,
  type ScreeningOutput,
  ScreeningOutputSchema,
} from '@libre/contracts'
import { generateText, Output } from 'ai'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { z } from 'zod'
import { screeningBatches, screeningPrompt } from '../agents/screening'
import {
  getStoredPaper,
  listDecidedPapers,
  listUndecidedPapers,
  type StoredPaper,
  setPaperIncluded,
} from '../db/papers'
import { getPassage, listPassages } from '../db/passages'
import { saveEvidence, saveScreeningDecisions } from '../db/screening'
import { rankPapers } from '../search/ranker'

export const ScreenInputSchema = z.object({
  paperIds: z.array(PaperIdSchema).optional(),
})
export type ScreenInput = z.infer<typeof ScreenInputSchema>

export interface ScreeningDeps {
  /** Tests replace the ranker to keep the paper order fixed. */
  rank?: typeof rankPapers
}

interface ScreenCheckpoint {
  draft?: ScreeningOutput
  approved?: boolean
  /** Batches answered so far, while the draft is not finished. */
  partial?: ScreeningOutput & { done: string[] }
}

/** The most relevant papers screened per run; the rest wait for the next run. */
export const SCREEN_PER_RUN = 100

/** Batches that may fail in a row before the job gives up, as the model is likely down. */
const MAX_FAILURES_IN_ROW = 4

/**
 * What the model may answer. Looser than `ScreeningOutputSchema`: small models leave out `by` and
 * `confirmed`, or write "Include". `toScreeningOutput` turns it into the strict shape.
 */
export const ScreeningAnswerSchema = z.object({
  decisions: z.array(
    z.object({
      paperId: z.string(),
      decision: z.string(),
      reason: z.string().optional(),
    }),
  ),
  evidence: z
    .array(
      z.object({
        paperId: z.string(),
        column: z.string(),
        value: z.union([z.string(), z.number()]),
        passageId: z.string(),
      }),
    )
    .optional(),
})
export type ScreeningAnswer = z.infer<typeof ScreeningAnswerSchema>

const COLUMNS = new Set(['method', 'dataset', 'metric', 'result'])

/** The strict shape, keeping only entries that make sense. Unknown ids are dropped by `clean`. */
export function toScreeningOutput(answer: ScreeningAnswer): ScreeningOutput {
  const decisions = answer.decisions.flatMap((d): ScreeningOutput['decisions'] => {
    const word = d.decision.trim().toLowerCase()
    const decision = word.startsWith('incl')
      ? 'include'
      : word.startsWith('excl')
        ? 'exclude'
        : null
    if (!decision) return []
    const paperId = PaperIdSchema.safeParse(d.paperId.trim())
    if (!paperId.success) return []
    return [
      { paperId: paperId.data, decision, reason: d.reason?.trim() || '', by: 'agent' as const },
    ]
  })
  const evidence = (answer.evidence ?? []).flatMap((cell) => {
    const column = cell.column.trim().toLowerCase()
    const paperId = PaperIdSchema.safeParse(cell.paperId.trim())
    const passageId = PassageIdSchema.safeParse(cell.passageId.trim())
    const value = String(cell.value).trim()
    if (!COLUMNS.has(column) || !paperId.success || !passageId.success || !value) return []
    return [
      {
        paperId: paperId.data,
        column: column as EvidenceCell['column'],
        value,
        passageId: passageId.data,
        confirmed: false,
      },
    ]
  })
  return { decisions, evidence }
}

const isCancel = (e: unknown, signal: AbortSignal) =>
  signal.aborted || (e instanceof Error && e.name === 'AbortError')

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function counts(output: ScreeningOutput): { decisions: number; evidence: number } {
  return { decisions: output.decisions.length, evidence: output.evidence.length }
}

/**
 * Keep only decisions about papers the job was given, and only evidence that cites a visible
 * passage of an included paper. A model that invents an id cannot store it.
 */
function clean(
  db: BetterSQLite3Database,
  ranked: Paper[],
  output: ScreeningOutput,
): ScreeningOutput {
  const known = new Set(ranked.map((paper) => paper.id))
  const decisions = output.decisions
    .filter((decision) => known.has(decision.paperId))
    .map((decision) => ({ ...decision, by: 'agent' as const }))
  const included = new Set(
    decisions
      .filter((decision) => decision.decision === 'include')
      .map((decision) => decision.paperId),
  )
  const evidence: EvidenceCell[] = output.evidence.filter((cell) => {
    if (!included.has(cell.paperId)) return false
    const passage = getPassage(db, cell.passageId)
    return passage !== null && passage.paperId === cell.paperId
  })
  return { decisions, evidence }
}

/**
 * Screen the papers the researcher has not decided on. The model suggests decisions and evidence
 * cells; one `screened_papers` approval confirms both. A rejected answer changes nothing. Finished
 * work goes into the checkpoint, so a re-run after approval does not call the model again.
 */
export function createScreenJob(deps: ScreeningDeps = {}): JobHandler<ScreenInput> {
  return {
    type: 'literature.screen',
    input: ScreenInputSchema,
    // One step per batch of papers; a large library has many batches.
    limits: { maxSteps: 1000, maxMs: 60 * 60_000 },

    async run(ctx, input) {
      const checkpoint = ctx.getCheckpoint<ScreenCheckpoint>()
      if (checkpoint?.approved && checkpoint.draft) return counts(checkpoint.draft)

      const papers: StoredPaper[] = input.paperIds
        ? input.paperIds
            .map((id) => getStoredPaper(ctx.db, id))
            .filter((paper): paper is StoredPaper => paper !== null)
        : listUndecidedPapers(ctx.db).map((paper) => ({ ...paper, sourceIds: {} }))
      if (papers.length === 0) {
        ctx.audit({
          actor: 'system',
          action: 'screening.empty',
          model: null,
          promptHash: null,
          detail: {},
        })
        return { decisions: 0, evidence: 0 }
      }

      const ranked = (deps.rank ?? rankPapers)(papers, listDecidedPapers(ctx.db))
      let draft = checkpoint?.draft

      if (!draft) {
        const [screening] = ctx.models.forAgent('screening')
        if (!screening) throw new Error('No screening model is assigned')
        const passages = new Map<string, Passage[]>(
          ranked.map((paper) => [
            paper.id,
            listPassages(ctx.db, paper.id).filter((passage) => !passage.hiddenTextFlag),
          ]),
        )
        // One call per batch, so no prompt grows past a model's context. Each answered batch goes
        // into the checkpoint, so a retry goes on with the next one. A batch the model cannot
        // answer is split in two; a single paper it still cannot answer stays undecided.
        const partial = checkpoint?.partial ?? { done: [], decisions: [], evidence: [] }
        const done = new Set(partial.done)
        const prompts: string[] = []
        const round = ranked.slice(0, SCREEN_PER_RUN)
        const todo = round.filter((paper) => !done.has(paper.id))
        const queue = screeningBatches(todo, passages)
        const skipped: string[] = []
        let failuresInRow = 0
        while (queue.length > 0) {
          const batch = queue.shift() as Paper[]
          const prompt = screeningPrompt(batch, passages)
          ctx.progress(`Screening the ${round.length} most relevant papers`, {
            done: done.size,
            total: round.length,
          })
          let answer: ScreeningAnswer | undefined
          try {
            const result = await generateText({
              model: screening.model,
              prompt,
              output: Output.object({ schema: ScreeningAnswerSchema }),
              abortSignal: ctx.signal,
            })
            answer = result.output ?? undefined
            if (!answer) throw new Error('The screening model returned no answer')
          } catch (e) {
            if (isCancel(e, ctx.signal)) throw e
            failuresInRow++
            if (failuresInRow >= MAX_FAILURES_IN_ROW) throw e
            const message = e instanceof Error ? e.message : String(e)
            if (batch.length > 1) {
              const half = Math.ceil(batch.length / 2)
              queue.unshift(batch.slice(0, half), batch.slice(half))
              ctx.progress(
                `The model could not answer ${batch.length} papers at once (${message}); trying smaller groups`,
              )
            } else {
              skipped.push((batch[0] as Paper).id)
              for (const paper of batch) done.add(paper.id)
              ctx.progress(`Left undecided: ${(batch[0] as Paper).title} (${message})`)
            }
            ctx.step()
            continue
          }
          failuresInRow = 0
          ctx.step()
          const cleaned = clean(ctx.db, batch, toScreeningOutput(answer))
          partial.decisions.push(...cleaned.decisions)
          partial.evidence.push(...cleaned.evidence)
          for (const paper of batch) done.add(paper.id)
          partial.done = [...done]
          prompts.push(prompt)
          ctx.checkpoint({ partial })
        }
        const remaining = ranked.length - round.length
        if (remaining > 0 || skipped.length > 0) {
          ctx.progress(
            [
              remaining > 0
                ? `${remaining} less relevant papers wait for the next screening run.`
                : '',
              skipped.length > 0
                ? `${skipped.length} papers stay undecided; screen them by hand.`
                : '',
            ]
              .filter(Boolean)
              .join(' '),
          )
        }
        const prompt = prompts.join('\n')
        draft = { decisions: partial.decisions, evidence: partial.evidence }
        saveScreeningDecisions(ctx.db, draft.decisions)
        saveEvidence(
          ctx.db,
          draft.evidence.map((cell) => ({ ...cell, confirmed: false })),
        )
        ctx.dataChanged('screening')
        ctx.audit({
          actor: 'agent',
          action: 'screening.generated',
          model: screening.ref,
          promptHash: sha256(prompt),
          detail: {
            papers: Math.min(ranked.length, SCREEN_PER_RUN),
            waiting: Math.max(0, ranked.length - SCREEN_PER_RUN),
            ...counts(draft),
          },
        })
        ctx.checkpoint({ draft })
      }

      const outcome = ctx.approval<ScreeningOutput>('screened_papers', 'screened_papers', draft)
      if (outcome.status === 'rejected') {
        ctx.audit({
          actor: 'researcher',
          action: 'screening.rejected',
          model: null,
          promptHash: null,
          detail: { reason: outcome.reason ?? null },
        })
        return { decisions: 0, evidence: 0 }
      }

      let final = draft
      if (outcome.status === 'edited') {
        const edited = ScreeningOutputSchema.safeParse(outcome.value)
        if (!edited.success) {
          throw new Error(`The edited screening is not valid: ${z.prettifyError(edited.error)}`)
        }
        final = clean(ctx.db, ranked, edited.data)
      }

      for (const decision of final.decisions) {
        setPaperIncluded(ctx.db, decision.paperId, decision.decision === 'include')
      }
      saveScreeningDecisions(
        ctx.db,
        final.decisions.map((decision) => ({ ...decision, by: 'researcher' })),
      )
      saveEvidence(
        ctx.db,
        final.evidence.map((cell) => ({ ...cell, confirmed: true })),
      )
      ctx.dataChanged('papers')
      ctx.dataChanged('evidence')

      // Screening reads abstracts, so most included papers have no cited cell yet. Read their PDFs
      // and extract the evidence next. The key makes a re-run start the same job, not a second.
      const cited = new Set<string>(final.evidence.map((cell) => cell.paperId))
      const needEvidence = final.decisions
        .filter((decision) => decision.decision === 'include' && !cited.has(decision.paperId))
        .map((decision) => decision.paperId)
      if (needEvidence.length > 0) {
        ctx.enqueue('extract', {
          module: 'literature',
          type: 'literature.extract',
          input: { paperIds: needEvidence },
        })
      }

      ctx.audit({
        actor: 'researcher',
        action: 'screening.approved',
        model: null,
        promptHash: null,
        detail: counts(final),
      })
      ctx.checkpoint({ draft: final, approved: true })
      return counts(final)
    },
  }
}
