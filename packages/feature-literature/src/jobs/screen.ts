import { createHash } from 'node:crypto'
import {
  type EvidenceCell,
  type JobHandler,
  type Paper,
  PaperIdSchema,
  type Passage,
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
        // into the checkpoint, so a retry goes on with the next one.
        const partial = checkpoint?.partial ?? { done: [], decisions: [], evidence: [] }
        const done = new Set(partial.done)
        const prompts: string[] = []
        const todo = ranked.filter((paper) => !done.has(paper.id))
        for (const batch of screeningBatches(todo, passages)) {
          const prompt = screeningPrompt(batch, passages)
          ctx.progress(`Screening ${ranked.length} papers`, {
            done: done.size,
            total: ranked.length,
          })
          const result = await generateText({
            model: screening.model,
            prompt,
            output: Output.object({ schema: ScreeningOutputSchema }),
            abortSignal: ctx.signal,
          })
          if (!result.output) throw new Error('The screening model returned no answer')
          ctx.step()
          const cleaned = clean(ctx.db, batch, result.output)
          partial.decisions.push(...cleaned.decisions)
          partial.evidence.push(...cleaned.evidence)
          for (const paper of batch) done.add(paper.id)
          partial.done = [...done]
          prompts.push(prompt)
          ctx.checkpoint({ partial })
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
          detail: { papers: ranked.length, ...counts(draft) },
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
