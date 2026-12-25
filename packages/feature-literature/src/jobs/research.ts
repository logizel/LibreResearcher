import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Citation,
  type JobHandler,
  type Paper,
  type ProgressData,
  type ResearchInput,
  ResearchInputSchema,
  type SearchLogEntry,
  SOURCE_LABELS,
  type SourceId,
} from '@libre/contracts'
import { getStoredPaper } from '../db/papers'
import { latestApprovedPlan } from '../db/plans'
import { failureLines, isBusy } from '../sources/failures'
import type { SourceClient } from '../sources/types'
import { chaseCitations } from '../tools/citations'
import { defaultSearchClients, searchSources } from '../tools/search'

export interface ResearchDeps {
  clients?: SourceClient[]
  citationClients?: SourceClient[]
  /** Waits before a busy source is asked again. Tests do not wait. */
  wait?(ms: number, signal: AbortSignal): Promise<void>
}

/** Before a source that was busy is asked again: twice, each time later. */
const BUSY_WAITS_MS = [30_000, 60_000]

interface ResearchCheckpoint {
  done: string[]
}

/**
 * Research one sub-question: run its queries through the sources, save the papers, then follow the
 * citation graph of up to five papers that have an id. Finished queries go into the checkpoint, so a
 * re-run does not search again.
 */
/** Linked papers kept per direction (references, citing) for each followed paper. */
const CITATIONS_PER_PAPER = 15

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
      const log = new Map<string, SearchLogEntry>()
      const busy: { query: ResearchInput['queries'][number]; source: SourceId }[] = []
      const citations: Citation[] = []
      const errors: { source: string; message: string }[] = []
      const topic = [input.subQuestion.text, ...input.queries.map((q) => q.text)].join(' ')

      const search = async (query: ResearchInput['queries'][number], clients?: SourceClient[]) => {
        const result = await searchSources(
          {
            db: ctx.db,
            secret: ctx.secret,
            settings: ctx.settings,
            signal: ctx.signal,
            progress: (message, data) => ctx.progress(message, data),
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
          { clients },
        )
        papers.push(...result.papers)
        for (const entry of result.searchLog) {
          log.set(`${entry.source}|${entry.query}`, entry)
        }
        for (const e of result.errors) {
          if (isBusy(e.message)) busy.push({ query, source: e.source })
          errors.push(e)
        }
      }

      for (const [index, query] of input.queries.entries()) {
        if (done.has(query.text)) continue
        ctx.progress(`Researching "${input.subQuestion.text}": ${query.text}`, {
          done: index,
          total: input.queries.length,
        } satisfies ProgressData)
        await search(query, deps.clients)
        done.add(query.text)
        ctx.checkpoint({ done: [...done] })
      }

      // The jobs of one plan run side by side, and a source may refuse the crowd. Half of the
      // searches were lost that way in one real run, so a busy source is asked again, later.
      const wait = deps.wait ?? ((ms, signal) => sleep(ms, undefined, { signal }))
      for (const ms of BUSY_WAITS_MS) {
        const again = busy.splice(0)
        if (again.length === 0) break
        const names = [...new Set(again.map((b) => SOURCE_LABELS[b.source]))].join(', ')
        ctx.progress(
          `${names} had no time for ${again.length} searches. Asking again in ${ms / 1000} s.`,
        )
        await wait(ms, ctx.signal)
        for (const { query, source } of again) {
          const clients = (deps.clients ?? defaultSearchClients).filter((c) => c.id === source)
          await search(query, clients)
        }
      }
      const searchLog = [...log.values()]

      const withId = papers.filter((paper) => paper.doi || paper.arxivId || paper.pmid)
      const targets = [...new Map(withId.map((paper) => [paper.id, paper])).values()].slice(0, 5)
      for (const paper of targets) {
        const stored = getStoredPaper(ctx.db, paper.id)
        if (!stored) continue
        ctx.progress(`Following the citations of ${stored.title}`, {
          paper: { id: stored.id, title: stored.title },
        } satisfies ProgressData)
        const chased = await chaseCitations(
          ctx,
          stored,
          { clients: deps.citationClients },
          { yearFrom: years?.yearFrom, yearTo: years?.yearTo, topic, max: CITATIONS_PER_PAPER },
        )
        papers.push(...chased.papers)
        citations.push(...chased.citations)
        errors.push(...chased.errors)
        ctx.step()
      }

      const failures = failureLines(searchLog)
      ctx.progress(
        [
          `Found ${new Set(papers.map((p) => p.id)).size} papers for "${input.subQuestion.text}".`,
          ...(failures.length > 0 ? [`${failures.join('. ')}.`] : []),
        ].join(' '),
        { done: input.queries.length, total: input.queries.length } satisfies ProgressData,
      )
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
          failures,
          // Which sources failed, and why, once each.
          errors: [...new Map(errors.map((e) => [`${e.source}|${e.message}`, e])).values()],
        },
      })
      return { papers, citations, searchLog }
    },
  }
}

export const researchJob = createResearchJob()
