import {
  type EvidenceCell,
  type PaperId,
  PaperIdSchema,
  type Passage,
  type PassageId,
  PassageIdSchema,
  type QueryHandler,
  type ScreeningDecision,
  type SearchLogEntry,
} from '@libre/contracts'
import { asc, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { paperFromRow, setPaperIncluded } from './db/papers'
import { passageFromRow } from './db/passages'
import {
  lit_ChatMessages,
  lit_Evidence,
  lit_Papers,
  lit_Passages,
  lit_Screening,
  lit_SearchLog,
} from './db/schema'
import { saveScreeningDecisions } from './db/screening'
import { listChat } from './jobs/chat'
import type { ChatAnswer, EvidenceTable, PaperListAnswer, PdfAnswer } from './types'

// Queries the literature screens call. They read only `lit_` tables and return plain data.

const papersList: QueryHandler<Record<string, never>> = {
  input: z.object({}),
  run(ctx) {
    const rows = ctx.db
      .select()
      .from(lit_Papers)
      .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
      .all()

    const decisions = new Map<
      string,
      { agent?: ScreeningDecision; researcher?: ScreeningDecision }
    >()
    for (const row of ctx.db.select().from(lit_Screening).all()) {
      const decision: ScreeningDecision = {
        paperId: row.paperId,
        decision: row.decision,
        reason: row.reason,
        by: row.by,
      }
      const entry = decisions.get(row.paperId) ?? {}
      if (row.by === 'agent') entry.agent = decision
      else entry.researcher = decision
      decisions.set(row.paperId, entry)
    }

    const searchLog: SearchLogEntry[] = ctx.db
      .select()
      .from(lit_SearchLog)
      .orderBy(desc(lit_SearchLog.ts))
      .limit(50)
      .all()
      .reverse()
      .map((row) => ({
        source: row.source,
        query: row.query,
        subQuestionId: row.subQuestionId ?? undefined,
        resultCount: row.resultCount,
        ts: row.ts,
      }))

    return {
      papers: rows.map((row) => ({
        paper: paperFromRow(row),
        included: row.included,
        pdfStatus: row.pdfStatus ?? null,
        pdfError: row.pdfError ?? null,
        ...decisions.get(row.id),
      })),
      searchLog,
    } satisfies PaperListAnswer
  },
}

const papersDecide: QueryHandler<{
  paperId: PaperId
  decision: 'include' | 'exclude'
  reason?: string
}> = {
  input: z.object({
    paperId: PaperIdSchema,
    decision: z.enum(['include', 'exclude']),
    reason: z.string().optional(),
  }),
  run(ctx, { paperId, decision, reason }) {
    const paper = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.id, paperId)).get()
    if (!paper) throw new Error('Unknown paper.')
    setPaperIncluded(ctx.db, paperId, decision === 'include')
    saveScreeningDecisions(ctx.db, [
      {
        paperId,
        decision,
        reason:
          reason?.trim() ||
          (decision === 'include' ? 'Included by the researcher' : 'Excluded by the researcher'),
        by: 'researcher',
      },
    ])
    ctx.dataChanged('papers')
    return { ok: true }
  },
}

const evidenceList: QueryHandler<Record<string, never>> = {
  input: z.object({}),
  run(ctx) {
    const papers = ctx.db
      .select()
      .from(lit_Papers)
      .where(eq(lit_Papers.included, true))
      .orderBy(desc(lit_Papers.relevance), asc(lit_Papers.createdAt))
      .all()
    const cells = new Map<string, EvidenceCell[]>()
    for (const row of ctx.db.select().from(lit_Evidence).all()) {
      const list = cells.get(row.paperId) ?? []
      list.push({
        paperId: row.paperId,
        column: row.column,
        value: row.value,
        passageId: row.passageId,
        confirmed: row.confirmed,
      })
      cells.set(row.paperId, list)
    }
    return {
      papers: papers.map((paper) => ({
        paperId: paper.id,
        title: paper.title,
        cells: cells.get(paper.id) ?? [],
        pdfStatus: paper.pdfStatus ?? null,
        pdfError: paper.pdfError ?? null,
      })),
    } satisfies EvidenceTable
  },
}

const pdfGet: QueryHandler<{ paperId: PaperId; passageId?: PassageId }> = {
  input: z.object({ paperId: PaperIdSchema, passageId: PassageIdSchema.optional() }),
  async run(ctx, { paperId, passageId }) {
    const paper = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.id, paperId)).get()
    if (!paper?.pdfPath) throw new Error('No PDF has been stored for this paper.')
    const data = await ctx.readFile(paper.pdfPath)

    let passage: Passage | undefined
    if (passageId) {
      const row = ctx.db.select().from(lit_Passages).where(eq(lit_Passages.id, passageId)).get()
      // The viewer belongs to the researcher, so a passage flagged as hidden still gets its page.
      if (row && row.paperId === paperId) passage = passageFromRow(row)
    }
    return { data, passage } satisfies PdfAnswer
  },
}

const chatList: QueryHandler<undefined> = {
  input: z.undefined(),
  run(ctx): ChatAnswer {
    const messages = listChat(ctx.db)
    const ids = [...new Set(messages.flatMap((m) => m.passageIds))]
    const sources: ChatAnswer['sources'] = {}
    for (const id of ids) {
      const row = ctx.db.select().from(lit_Passages).where(eq(lit_Passages.id, id)).get()
      if (!row || row.hiddenTextFlag) continue
      const paper = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.id, row.paperId)).get()
      sources[id] = {
        paperId: row.paperId,
        title: paper?.title ?? 'Unknown paper',
        page: row.page,
        text: row.text.length > 400 ? `${row.text.slice(0, 397)}...` : row.text,
      }
    }
    return {
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text,
        passageIds: m.passageIds,
        createdAt: m.createdAt,
      })),
      sources,
    }
  },
}

const chatClear: QueryHandler<undefined> = {
  input: z.undefined(),
  run(ctx) {
    ctx.db.delete(lit_ChatMessages).run()
    ctx.dataChanged('chat')
  },
}

export const literatureQueries = {
  'papers.list': papersList,
  'papers.decide': papersDecide,
  'evidence.list': evidenceList,
  'pdf.get': pdfGet,
  'chat.list': chatList,
  'chat.clear': chatClear,
}
