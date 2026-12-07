import {
  type ImportPapersJobInput,
  ImportPapersJobInputSchema,
  type JobHandler,
} from '@libre/contracts'
import { savePapers } from '../db/papers'

/**
 * `literature.importPapers`: papers the researcher already has, such as their Zotero library. They
 * are saved like found papers (merged with any duplicate), then a process job fetches their PDFs.
 * They stay undecided, so they go through screening like the rest.
 */
export const importPapersJob: JobHandler<ImportPapersJobInput> = {
  type: 'literature.importPapers',
  input: ImportPapersJobInputSchema,
  limits: { maxSteps: 20, maxMs: 10 * 60_000 },

  async run(ctx, input) {
    if (ctx.getCheckpoint() === null) {
      ctx.progress(`Adding ${input.papers.length} papers from ${input.origin}`)
      const saved = savePapers(
        { db: ctx.db, signal: ctx.signal },
        input.papers.map((paper) => ({ ...paper, sources: [] })),
      )
      ctx.audit({
        actor: 'system',
        action: 'import.done',
        model: null,
        promptHash: null,
        detail: { origin: input.origin, papers: saved.length },
      })
      ctx.checkpoint({ paperIds: saved.map((paper) => paper.id) })
      ctx.dataChanged('papers')
    }
    const { paperIds } = ctx.getCheckpoint<{ paperIds: string[] }>() ?? { paperIds: [] }
    if (paperIds.length > 0) {
      ctx.enqueue('process', {
        module: 'literature',
        type: 'literature.process',
        input: { paperIds },
      })
    }
    return { papers: paperIds.length }
  },
}
