import type {
  CheckResult,
  Claim,
  ClaimCheckerOutput,
  ClaimId,
  GapId,
  PassageId,
  RunId,
  SectionId,
} from '@libre/contracts'
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/** Placeholder table that proves the migration pipeline. Replace it with the real writing tables. */
export const wr_DemoItems = sqliteTable('wr_demo_items', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  createdAt: integer('created_at').notNull(),
})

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
 * Claims embedded in a section, linked to cited passage IDs (`lit_`) and experiment run IDs
 * (`exp_`) by ID only (no cross-package foreign keys). Mirrors `Claim` in contracts.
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
