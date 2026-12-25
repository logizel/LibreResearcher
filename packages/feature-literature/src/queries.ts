import {
  type EvidenceCell,
  EvidenceCellSchema,
  type PaperId,
  PaperIdSchema,
  type Passage,
  type PassageId,
  PassageIdSchema,
  type QueryHandler,
  type ScreeningDecision,
  type SearchLogEntry,
} from '@libre/contracts'
import { asc, desc, eq, sql } from 'drizzle-orm'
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
import { confirmEvidence, removeEvidence, saveScreeningDecisions } from './db/screening'
import { listChat } from './jobs/chat'
import type {
  ChatAnswer,
  EvidenceTable,
  LiteratureOverview,
  PaperAnswer,
  PaperListAnswer,
  PdfAnswer,
} from './types'

const ColumnSchema = EvidenceCellSchema.shape.column

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** How many passages each paper has, and whether it has PDF passages (page above 0). */
function textByPaper(ctx: Parameters<QueryHandler<unknown>['run']>[0]) {
  const rows = ctx.db
    .select({
      paperId: lit_Passages.paperId,
      pdf: sql<number>`max(${lit_Passages.page} > 0)`,
    })
    .from(lit_Passages)
    .groupBy(lit_Passages.paperId)
    .all()
  return new Map(
    rows.map((row) => [row.paperId, row.pdf ? ('pdf' as const) : ('abstract' as const)]),
  )
}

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
      // Enough for every search of a review: the screen counts failures per source from this.
      .limit(1000)
      .all()
      .reverse()
      .map((row) => ({
        source: row.source,
        query: row.query,
        subQuestionId: row.subQuestionId ?? undefined,
        resultCount: row.resultCount,
        ts: row.ts,
        ...(row.error ? { error: row.error } : {}),
      }))

    return {
      papers: rows.map((row) => ({
        paper: paperFromRow(row),
        included: row.included,
        pdfStatus: row.pdfStatus ?? null,
        pdfError: row.pdfError ?? null,
        ...(row.pdfFallback ? { pdfFallback: row.pdfFallback } : {}),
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
    const quotes: NonNullable<EvidenceTable['quotes']> = {}
    for (const row of ctx.db.select().from(lit_Evidence).all()) {
      const list = cells.get(row.paperId) ?? []
      list.push({
        paperId: row.paperId,
        column: row.column,
        value: row.value,
        passageId: row.passageId,
        confirmed: row.confirmed,
        ...(row.quote !== null ? { quote: row.quote } : {}),
      })
      cells.set(row.paperId, list)
      const passage = ctx.db
        .select({ page: lit_Passages.page, text: lit_Passages.text })
        .from(lit_Passages)
        .where(eq(lit_Passages.id, row.passageId))
        .get()
      if (passage) quotes[row.passageId] = { page: passage.page, text: cut(passage.text, 320) }
    }
    const text = textByPaper(ctx)
    return {
      papers: papers.map((paper) => ({
        paperId: paper.id,
        title: paper.title,
        year: paper.year,
        cells: cells.get(paper.id) ?? [],
        text: text.get(paper.id) ?? 'none',
      })),
      quotes,
    } satisfies EvidenceTable
  },
}

/** The researcher confirms suggested cells: one cell, or the cells of one paper. */
const evidenceConfirm: QueryHandler<{
  paperId: PaperId
  column?: z.infer<typeof ColumnSchema>
}> = {
  input: z.object({ paperId: PaperIdSchema, column: ColumnSchema.optional() }),
  run(ctx, where) {
    const changed = confirmEvidence(ctx.db, where)
    ctx.audit({
      actor: 'researcher',
      action: 'evidence.confirmed',
      model: null,
      promptHash: null,
      detail: { cells: changed, paperId: where.paperId, column: where.column ?? null },
    })
    ctx.dataChanged('evidence')
    return { confirmed: changed }
  },
}

/** The researcher removes a wrong cell. */
const evidenceRemove: QueryHandler<{ paperId: PaperId; column: z.infer<typeof ColumnSchema> }> = {
  input: z.object({ paperId: PaperIdSchema, column: ColumnSchema }),
  run(ctx, { paperId, column }) {
    removeEvidence(ctx.db, paperId, column)
    ctx.audit({
      actor: 'researcher',
      action: 'evidence.removed',
      model: null,
      promptHash: null,
      detail: { paperId, column },
    })
    ctx.dataChanged('evidence')
    return { ok: true }
  },
}

/** Counts for the literature home screen. */
const overview: QueryHandler<undefined> = {
  input: z.undefined(),
  run(ctx): LiteratureOverview {
    const papers = ctx.db
      .select({
        total: sql<number>`count(*)`,
        undecided: sql<number>`coalesce(sum(${lit_Papers.included} is null), 0)`,
        included: sql<number>`coalesce(sum(${lit_Papers.included} = 1), 0)`,
        excluded: sql<number>`coalesce(sum(${lit_Papers.included} = 0), 0)`,
      })
      .from(lit_Papers)
      .get()
    const text = textByPaper(ctx)
    const includedIds = ctx.db
      .select({ id: lit_Papers.id })
      .from(lit_Papers)
      .where(eq(lit_Papers.included, true))
      .all()
    const evidence = ctx.db
      .select({
        suggested: sql<number>`coalesce(sum(${lit_Evidence.confirmed} = 0), 0)`,
        confirmed: sql<number>`coalesce(sum(${lit_Evidence.confirmed} = 1), 0)`,
        papers: sql<number>`count(distinct ${lit_Evidence.paperId})`,
      })
      .from(lit_Evidence)
      .get()
    const chat = ctx.db.select({ n: sql<number>`count(*)` }).from(lit_ChatMessages).get()
    return {
      papers: papers?.total ?? 0,
      undecided: papers?.undecided ?? 0,
      included: papers?.included ?? 0,
      excluded: papers?.excluded ?? 0,
      withPdf: [...text.values()].filter((t) => t === 'pdf').length,
      includedWithText: includedIds.filter((row) => text.has(row.id)).length,
      evidence: {
        suggested: evidence?.suggested ?? 0,
        confirmed: evidence?.confirmed ?? 0,
        papers: evidence?.papers ?? 0,
      },
      chatMessages: chat?.n ?? 0,
    }
  },
}

/** Titles and years of some papers, by id, for an approval that names them. */
const papersTitles: QueryHandler<{ ids: PaperId[] }> = {
  input: z.object({ ids: z.array(PaperIdSchema).max(2000) }),
  run(ctx, { ids }) {
    const out: Record<string, { title: string; year: number }> = {}
    for (const id of ids) {
      const row = ctx.db
        .select({ title: lit_Papers.title, year: lit_Papers.year })
        .from(lit_Papers)
        .where(eq(lit_Papers.id, id))
        .get()
      if (row) out[id] = row
    }
    return out
  },
}

/** One paper for the viewer. A paper with only its abstract has no PDF to draw. */
const paperGet: QueryHandler<{ paperId: PaperId; passageId?: PassageId }> = {
  input: z.object({ paperId: PaperIdSchema, passageId: PassageIdSchema.optional() }),
  run(ctx, { paperId, passageId }): PaperAnswer {
    const row = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.id, paperId)).get()
    if (!row) throw new Error('Unknown paper.')
    let passage: Passage | undefined
    if (passageId) {
      const p = ctx.db.select().from(lit_Passages).where(eq(lit_Passages.id, passageId)).get()
      if (p && p.paperId === paperId) passage = passageFromRow(p)
    }
    return { paper: paperFromRow(row), hasPdf: Boolean(row.pdfPath), passage }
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
  'evidence.confirm': evidenceConfirm,
  'evidence.remove': evidenceRemove,
  overview,
  'paper.get': paperGet,
  'papers.titles': papersTitles,
  'pdf.get': pdfGet,
  'chat.list': chatList,
  'chat.clear': chatClear,
}
