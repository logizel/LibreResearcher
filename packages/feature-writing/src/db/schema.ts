import type {
  CheckResult,
  Claim,
  ClaimCheckerOutput,
  ClaimId,
  GapId,
  PassageId,
  ProofId,
  RunId,
  SectionId,
} from '@libre/contracts'
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { VenueProfile } from '../venues'

/**
 * Manuscript sections and their ordering. Mirrors `ManuscriptSection` in contracts, with optional
 * `gapId` referencing an `idea_` gap by ID only (no cross-package foreign key).
 */
export const wr_Sections = sqliteTable(
  'wr_sections',
  {
    id: text('id').$type<SectionId>().primaryKey(),
    title: text('title').notNull(),
    order: integer('sort_order').notNull(),
    gapId: text('gap_id').$type<GapId>(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('wr_sections_order_idx').on(t.order)],
)

/**
 * Versioned TipTap/ProseMirror JSON snapshots per section. Mirrors `SectionVersion` in contracts.
 */
export const wr_SectionVersions = sqliteTable(
  'wr_section_versions',
  {
    id: text('id').primaryKey(),
    sectionId: text('section_id')
      .$type<SectionId>()
      .notNull()
      .references(() => wr_Sections.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    doc: text('doc', { mode: 'json' }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('wr_section_versions_section_version_uq').on(t.sectionId, t.version),
    index('wr_section_versions_section_idx').on(t.sectionId, t.createdAt),
  ],
)

/**
 * Claims embedded in a section, linked to cited passage IDs (`lit_`), experiment run IDs and proof
 * IDs (`exp_`) by ID only (no cross-package foreign keys). Mirrors `Claim` in contracts.
 */
export const wr_Claims = sqliteTable(
  'wr_claims',
  {
    id: text('id').$type<ClaimId>().primaryKey(),
    sectionId: text('section_id')
      .$type<SectionId>()
      .notNull()
      .references(() => wr_Sections.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    passageIds: text('passage_ids', { mode: 'json' }).$type<PassageId[]>().notNull(),
    runIds: text('run_ids', { mode: 'json' }).$type<RunId[]>().notNull(),
    proofIds: text('proof_ids', { mode: 'json' }).$type<ProofId[]>().notNull().default([]),
    status: text('status').$type<Claim['status']>().notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('wr_claims_section_idx').on(t.sectionId),
    index('wr_claims_status_idx').on(t.status),
  ],
)

/**
 * Verification check outcomes for claims and sections. Mirrors `CheckResult` in contracts, plus
 * optional two-family `verdicts` from `ClaimCheckerOutput` and a `checkedAt` timestamp.
 */
export const wr_CheckResults = sqliteTable(
  'wr_check_results',
  {
    id: text('id').primaryKey(),
    claimId: text('claim_id')
      .$type<ClaimId>()
      .references(() => wr_Claims.id, { onDelete: 'cascade' }),
    sectionId: text('section_id')
      .$type<SectionId>()
      .references(() => wr_Sections.id, { onDelete: 'cascade' }),
    check: text('check_type').$type<CheckResult['check']>().notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    detail: text('detail').notNull(),
    verdicts: text('verdicts', { mode: 'json' }).$type<ClaimCheckerOutput['verdicts'] | null>(),
    checkedAt: integer('checked_at').notNull(),
  },
  (t) => [
    check(
      'wr_check_results_target_chk',
      sql`${t.claimId} IS NOT NULL OR ${t.sectionId} IS NOT NULL`,
    ),
    index('wr_check_results_claim_idx').on(t.claimId, t.check),
    index('wr_check_results_section_idx').on(t.sectionId),
    index('wr_check_results_checked_at_idx').on(t.checkedAt),
  ],
)

/** The venue's rules for this project (see `src/venues.ts`). One row: `current`. */
export const wr_Venue = sqliteTable('wr_venue', {
  id: text('id').$type<'current'>().primaryKey(),
  profile: text('profile', { mode: 'json' }).$type<VenueProfile>().notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** One point a reviewer raised, and what the researcher did with it. */
export interface ReviewPoint {
  id: string
  text: string
  sendTo: 'research' | 'experiment' | 'drafting'
  /** For research points: what to search for. */
  query?: string
  status: 'open' | 'sent' | 'dismissed'
}

/** Mock reviews of the draft: several reviewers and an area chair per review job. */
export const wr_Reviews = sqliteTable(
  'wr_reviews',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id').notNull(),
    reviewer: text('reviewer').notNull(),
    isAreaChair: integer('is_area_chair', { mode: 'boolean' }).notNull(),
    summary: text('summary').notNull(),
    points: text('points', { mode: 'json' }).$type<ReviewPoint[]>().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('wr_reviews_job_idx').on(t.jobId)],
)

/** Something a check could not settle. The researcher may accept it with a written reason. */
export interface OpenItem {
  /** Made from the text in question, so any edit to it asks again. */
  key: string
  text: string
}

/** One check of the final checks, with the places that failed. */
export interface FinalCheck {
  check: 'claim' | 'prose' | 'doi' | 'similarity' | 'venue'
  ok: boolean
  detail: string
  /** What must be fixed in the paper. */
  items: string[]
  /** What the researcher may also accept, with a reason. */
  open?: OpenItem[]
  /** How many items the researcher accepted. */
  accepted?: number
}

/** What the researcher accepted in the final checks, and why. */
export const wr_Signoffs = sqliteTable('wr_signoffs', {
  key: text('key').primaryKey(),
  check: text('check_type').$type<FinalCheck['check']>().notNull(),
  text: text('text').notNull(),
  reason: text('reason').notNull(),
  createdAt: integer('created_at').notNull(),
})

/** The paper's own title and authors. One row: `current`. */
export const wr_Paper = sqliteTable('wr_paper', {
  id: text('id').$type<'current'>().primaryKey(),
  title: text('title').notNull(),
  authors: text('authors', { mode: 'json' }).$type<string[]>().notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** Each run of the final checks before export. The newest one decides whether export may run. */
export const wr_FinalChecks = sqliteTable('wr_final_checks', {
  id: text('id').primaryKey(),
  ok: integer('ok', { mode: 'boolean' }).notNull(),
  results: text('results', { mode: 'json' }).$type<FinalCheck[]>().notNull(),
  /** A fingerprint of the manuscript they checked. A later edit makes them stale. */
  manuscriptHash: text('manuscript_hash').notNull(),
  createdAt: integer('created_at').notNull(),
})

/** Files that the export wrote, inside the project's `exports/` folder. */
export const wr_Exports = sqliteTable('wr_exports', {
  id: text('id').primaryKey(),
  format: text('format').$type<'docx' | 'latex' | 'pdf'>().notNull(),
  /** Relative to the project folder, such as `exports/2026-12-07-docx`. */
  folder: text('folder').notNull(),
  files: text('files', { mode: 'json' }).$type<string[]>().notNull(),
  createdAt: integer('created_at').notNull(),
})
