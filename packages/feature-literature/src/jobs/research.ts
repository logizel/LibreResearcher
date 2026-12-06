import {
  type Citation,
  type JobHandler,
  type Paper,
  type ResearchInput,
  ResearchInputSchema,
  type SearchLogEntry,
} from '@libre/contracts'
import { getStoredPaper } from '../db/papers'
import { latestApprovedPlan } from '../db/plans'
import type { SourceClient } from '../sources/types'
import { chaseCitations } from '../tools/citations'
import { searchSources } from '../tools/search'

export interface ResearchDeps {
  clients?: SourceClient[]
  citationClients?: SourceClient[]
}

interface ResearchCheckpoint {
  done: string[]
}

/**
 * Research one sub-question: run its queries through the sources, save the papers, then follow the
 * citation graph of up to five papers that have an id. Finished queries go into the checkpoint, so a
 * re-run does not search again.
 */
export function createResearchJob(deps: ResearchDeps = {}): JobHandler<ResearchInput> {
  return {
    type: 'literature.research',
    input: ResearchInputSchema,
    limits: { maxSteps: 200, maxMs: 20 * 60_000 },

    async run(ctx, input) {
      const checkpoint = ctx.getCheckpoint<ResearchCheckpoint>() ?? { done: [] }
      const done = new Set(checkpoint.done)
      const years = latestApprovedPlan(ctx.db)
      const papers: Paper[] = []
      const searchLog: SearchLogEntry[] = []
      const citations: Citation[] = []

      for (const query of input.queries) {
        if (done.has(query.text)) continue
        ctx.progress(`Researching "${input.subQuestion.text}": ${query.text}`)
        const result = await searchSources(
          {
            db: ctx.db,
            secret: ctx.secret,
            settings: ctx.settings,
            signal: ctx.signal,
            progress: (message) => ctx.progress(message),
            step: () => ctx.step(),
            jobId: ctx.jobId,
          },
          {
            text: query.text,
            yearFrom: years?.yearFrom,
            yearTo: years?.yearTo,
            limit: 30,
            subQuestionId: input.subQuestion.id,
            jobId: ctx.jobId,
          },
          { clients: deps.clients },
        )
        papers.push(...result.papers)
        searchLog.push(...result.searchLog)
        done.add(query.text)
        ctx.checkpoint({ done: [...done] })
      }

      const withId = papers.filter((paper) => paper.doi || paper.arxivId || paper.pmid)
      const targets = [...new Map(withId.map((paper) => [paper.id, paper])).values()].slice(0, 5)
      for (const paper of targets) {
        const stored = getStoredPaper(ctx.db, paper.id)
        if (!stored) continue
        const chased = await chaseCitations(ctx, stored, { clients: deps.citationClients })
        papers.push(...chased.papers)
        citations.push(...chased.citations)
        ctx.step()
      }

      ctx.dataChanged('papers')
      ctx.audit({
        actor: 'system',
        action: 'research.done',
        model: null,
        promptHash: null,
        detail: {
          subQuestionId: input.subQuestion.id,
          queries: input.queries.length,
          papers: papers.length,
          citations: citations.length,
        },
      })
      return { papers, citations, searchLog }
    },
  }
}

export const researchJob = createResearchJob()
