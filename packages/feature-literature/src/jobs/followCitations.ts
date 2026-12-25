import type { JobHandler, PaperId } from '@libre/contracts'
import { z } from 'zod'
import { getStoredPaper, listCitations, listStoredPapers } from '../db/papers'
import { latestApprovedPlan, topicQuery } from '../db/plans'
import { rankByTopic, topicScorer } from '../search/topic'
import type { SourceClient } from '../sources/types'
import { chaseCitations } from '../tools/citations'

export const FollowInputSchema = z.object({}).strict()
export type FollowInput = z.infer<typeof FollowInputSchema>

export interface FollowDeps {
  citationClients?: SourceClient[]
}

interface Checkpoint {
  paperIds: PaperId[]
  done: PaperId[]
  added: number
}

/** Included papers whose references and citing papers are looked up per run. */
export const FOLLOW_PER_RUN = 25
const KEEP_PER_DIRECTION = 10

/**
 * After screening: looks up what the included papers cite, and what cites them. The searches find
 * papers by their words; this finds the ones a field keeps citing under another name. New papers
 * wait, undecided, for the next screening. A paper is followed once.
 */
export function createFollowJob(deps: FollowDeps = {}): JobHandler<FollowInput> {
  return {
    type: 'literature.followCitations',
    input: FollowInputSchema,
    limits: { maxSteps: 300, maxMs: 30 * 60_000 },

    async run(ctx) {
      const saved = ctx.getCheckpoint<Checkpoint>()
      const library = listStoredPapers(ctx.db)
      const query = topicQuery(ctx.db)
      const scorer = topicScorer(library, query)
      let state = saved
      if (!state) {
        const citations = listCitations(ctx.db)
        // A paper whose references are stored was followed before, here or while searching. One or
        // two links can also come from following another paper.
        const links = new Map<string, number>()
        for (const c of citations) links.set(c.citingPaperId, (links.get(c.citingPaperId) ?? 0) + 1)
        const included = listStoredPapers(ctx.db, { included: true }).filter(
          (p) => (p.doi || p.arxivId || p.pmid) && (links.get(p.id) ?? 0) < 3,
        )
        state = {
          paperIds: rankByTopic(included, library, query, citations)
            .slice(0, FOLLOW_PER_RUN)
            .map((p) => p.id),
          done: [],
          added: 0,
        }
        ctx.checkpoint(state)
      }
      const known = new Set(library.map((p) => p.id))
      const years = latestApprovedPlan(ctx.db)
      const failed = new Map<string, number>()
      for (const [i, id] of state.paperIds.entries()) {
        if (state.done.includes(id)) continue
        ctx.signal.throwIfAborted()
        const paper = getStoredPaper(ctx.db, id)
        if (!paper) continue
        ctx.progress(`Following the citations of ${paper.title}`, {
          done: i,
          total: state.paperIds.length,
        })
        const chased = await chaseCitations(
          ctx,
          paper,
          { clients: deps.citationClients },
          {
            yearFrom: years?.yearFrom,
            yearTo: years?.yearTo,
            score: scorer.score,
            max: KEEP_PER_DIRECTION,
          },
        )
        ctx.signal.throwIfAborted()
        for (const e of chased.errors) failed.set(e.source, (failed.get(e.source) ?? 0) + 1)
        let added = 0
        for (const p of chased.papers) {
          if (known.has(p.id)) continue
          known.add(p.id)
          added++
        }
        state = { ...state, done: [...state.done, id], added: state.added + added }
        ctx.checkpoint(state)
        ctx.step()
      }
      const failures = [...failed].map(([s, n]) => `${s} failed for ${n}`).join(', ')
      ctx.progress(
        `${state.added} new papers found through the citations of ${state.done.length} included papers.${
          state.added > 0 ? ' Run screening again to look at them.' : ''
        }${failures ? ` (${failures})` : ''}`,
        { done: state.paperIds.length, total: state.paperIds.length },
      )
      ctx.dataChanged('papers')
      ctx.audit({
        actor: 'system',
        action: 'citations.followed',
        model: null,
        promptHash: null,
        detail: {
          papers: state.done.length,
          added: state.added,
          failed: Object.fromEntries(failed),
        },
      })
      return { papers: state.done.length, added: state.added }
    },
  }
}
