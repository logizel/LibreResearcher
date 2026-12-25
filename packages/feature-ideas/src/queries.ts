import { GapIdSchema, type PassageId, type QueryHandler } from '@libre/contracts'
import { z } from 'zod'
import { shortCite } from './cite'
import { chooseGap, chosenGapId, listDebates, listStoredGaps } from './db/store'
import type { IdeasOverview } from './types'

const overview: QueryHandler<undefined> = {
  input: z.undefined(),
  async run(ctx): Promise<IdeasOverview> {
    const gaps = listStoredGaps(ctx.db)
    const debates = listDebates(ctx.db).map(({ map, priorWork, novelty }) => ({
      map,
      priorWork,
      novelty,
    }))
    const ids = new Set<PassageId>([
      ...gaps.flatMap((g) => g.evidence),
      ...debates.flatMap((d) => d.map.arguments.flatMap((a) => a.supports)),
    ])
    const passages: IdeasOverview['passages'] = {}
    const cites = new Map<string, string | undefined>()
    for (const id of ids) {
      if (ctx.signal.aborted) break
      const p = await ctx.ports.passages.getPassage(id)
      if (!p) continue
      if (!cites.has(p.paperId)) {
        const paper = await ctx.ports.papers.getPaper(p.paperId)
        cites.set(p.paperId, paper ? shortCite(paper) : undefined)
      }
      const cite = cites.get(p.paperId)
      passages[id] = {
        paperId: p.paperId,
        page: p.page,
        text: p.text.slice(0, 400),
        ...(cite ? { cite } : {}),
      }
    }
    const confirmed = await ctx.ports.evidence.getConfirmedTable()
    return {
      evidence: {
        cells: confirmed.length,
        papers: new Set(confirmed.map((c) => c.paperId)).size,
      },
      gaps: gaps.map(({ jobId: _j, ...g }) => g),
      debates,
      chosenGapId: chosenGapId(ctx.db),
      passages,
    }
  },
}

/**
 * The researcher picks another gap later, when no debate is waiting for an answer. A debate that
 * waits is answered through its approval instead.
 */
const choose: QueryHandler<{ gapId: z.infer<typeof GapIdSchema> }> = {
  input: z.object({ gapId: GapIdSchema }),
  run(ctx, { gapId }) {
    if (!listStoredGaps(ctx.db).some((g) => g.id === gapId)) {
      throw new Error(`Gap ${gapId} does not exist`)
    }
    chooseGap(ctx.db, gapId, 'researcher')
    ctx.audit({
      actor: 'researcher',
      action: 'gap.chosen',
      model: null,
      promptHash: null,
      detail: { gapId },
    })
    ctx.dataChanged('gaps')
  },
}

export const ideasQueries = { overview, 'gaps.choose': choose }
