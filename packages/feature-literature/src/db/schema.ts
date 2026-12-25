import type {
  EvidenceCell,
  PaperId,
  PassageId,
  ResearchBrief,
  ScreeningDecision,
  SearchQuery,
  SourceId,
  SubQuestion,
} from '@libre/contracts'
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/** One row per paper, de-duplicated across sources. */
export const lit_Papers = sqliteTable(
  'lit_papers',
  {
    id: text('id').$type<PaperId>().primaryKey(),
    /** `paperDedupKey()` from contracts: doi, arXiv id, pmid, or title + year + first author. */
    dedupKey: text('dedup_key').notNull(),
    doi: text('doi'),
    arxivId: text('arxiv_id'),
    pmid: text('pmid'),
    title: text('title').notNull(),
    year: integer('year').notNull(),
    authors: text('authors', { mode: 'json' }).$type<string[]>().notNull(),
    venue: text('venue'),
    abstract: text('abstract'),
    oaPdfUrl: text('oa_pdf_url'),
    sources: text('sources', { mode: 'json' }).$type<SourceId[]>().notNull(),
    /** The id each source uses, for citation lookups. Never shown in a `Paper`. */
    sourceIds: text('source_ids', { mode: 'json' })
      .$type<Partial<Record<SourceId, string>>>()
      .notNull(),
    /** Search relevance, higher is better. */
    relevance: real('relevance'),
    /** The researcher's screening decision, or null while undecided. */
    included: integer('included', { mode: 'boolean' }),
    /** Path inside the project folder, such as `pdfs/pap_....pdf`. */
    pdfPath: text('pdf_path'),
    pdfStatus: text('pdf_status').$type<'pending' | 'ok' | 'failed'>(),
    /** Why the PDF could not be found or read: a short message, never a URL or a key. */
    pdfError: text('pdf_error'),
    /** Why the basic reader (PDF.js) read this PDF instead of Docling. Null when Docling did. */
    pdfFallback: text('pdf_fallback'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('lit_papers_dedup_key_uq').on(t.dedupKey)],
)

/** Directed citation links. No foreign keys, so a paper can be deleted without cascading. */
export const lit_Citations = sqliteTable(
  'lit_citations',
  {
    citingPaperId: text('citing_paper_id').$type<PaperId>().notNull(),
    citedPaperId: text('cited_paper_id').$type<PaperId>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.citingPaperId, t.citedPaperId] }),
    index('lit_citations_cited_idx').on(t.citedPaperId),
  ],
)

/** Every query sent to a source, for the methods section and the search log. */
export const lit_SearchLog = sqliteTable(
  'lit_search_log',
  {
    id: text('id').primaryKey(),
    source: text('source').$type<SourceId>().notNull(),
    query: text('query').notNull(),
    subQuestionId: text('sub_question_id'),
    resultCount: integer('result_count').notNull(),
    ts: integer('ts').notNull(),
    jobId: text('job_id'),
    /** Why the source failed, without URLs or keys. Null when the search worked. */
    error: text('error'),
  },
  (t) => [index('lit_search_log_job_idx').on(t.jobId)],
)

/** The planner's output for one job, kept while the approval is pending and after it. */
export const lit_Plans = sqliteTable('lit_plans', {
  jobId: text('job_id').primaryKey(),
  topic: text('topic').notNull(),
  venue: text('venue').notNull(),
  yearFrom: integer('year_from').notNull(),
  yearTo: integer('year_to').notNull(),
  brief: text('brief', { mode: 'json' }).$type<ResearchBrief>().notNull(),
  subQuestions: text('sub_questions', { mode: 'json' }).$type<SubQuestion[]>().notNull(),
  queries: text('queries', { mode: 'json' }).$type<SearchQuery[]>().notNull(),
  approved: integer('approved', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** A citable piece of a paper. Hidden text is kept but never shown to agents. */
export const lit_Passages = sqliteTable(
  'lit_passages',
  {
    id: text('id').$type<PassageId>().primaryKey(),
    paperId: text('paper_id').$type<PaperId>().notNull(),
    text: text('text').notNull(),
    page: integer('page').notNull(),
    bbox: text('bbox', { mode: 'json' }).$type<[number, number, number, number] | null>(),
    section: text('section'),
    kind: text('kind').$type<'text' | 'table'>().notNull(),
    hiddenTextFlag: integer('hidden_text_flag', { mode: 'boolean' }).notNull().default(false),
    /** Row in the sqlite-vec table, when this passage has an embedding. */
    vecRowid: integer('vec_rowid'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('lit_passages_paper_idx').on(t.paperId)],
)

/** Screening suggestions by the agent and decisions by the researcher, kept side by side. */
export const lit_Screening = sqliteTable(
  'lit_screening',
  {
    paperId: text('paper_id').$type<PaperId>().notNull(),
    by: text('by').$type<ScreeningDecision['by']>().notNull(),
    decision: text('decision').$type<ScreeningDecision['decision']>().notNull(),
    reason: text('reason').notNull(),
    ts: integer('ts').notNull(),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.by] })],
)

/** The evidence table. Every cell points at the passage that supports it. */
export const lit_Evidence = sqliteTable(
  'lit_evidence',
  {
    paperId: text('paper_id').$type<PaperId>().notNull(),
    column: text('column').$type<EvidenceCell['column']>().notNull(),
    value: text('value').notNull(),
    passageId: text('passage_id').$type<PassageId>().notNull(),
    confirmed: integer('confirmed', { mode: 'boolean' }).notNull().default(false),
    /**
     * The words of the passage the value rests on. Set by the evidence job, which read the whole
     * paper; empty when it had none. Null for a cell suggested from the abstract while screening.
     */
    quote: text('quote'),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.column] })],
)

/**
 * "Ask the library": the researcher's questions and the answers, each answer with the passages it
 * cites. An answer cites only passages it was shown.
 */
export const lit_ChatMessages = sqliteTable(
  'lit_chat_messages',
  {
    id: text('id').primaryKey(),
    role: text('role').$type<'researcher' | 'assistant'>().notNull(),
    text: text('text').notNull(),
    passageIds: text('passage_ids', { mode: 'json' }).$type<PassageId[]>().notNull(),
    jobId: text('job_id'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('lit_chat_messages_created_idx').on(t.createdAt)],
)
