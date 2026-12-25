import type { ArgumentMap, Gap, GapId, ModelRef, PassageId } from '@libre/contracts'
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { Novelty } from '../types'

/** One anonymous review of a gap by one gap-finder model. */
export interface GapReview {
  /** Which model reviewed, for the audit trail. The reviewer never saw who proposed the gap. */
  reviewer: ModelRef
  score: number
  reason: string
}

/**
 * Gaps the gap finder proposed. Mirrors `Gap` in contracts, plus the anonymous peer reviews and
 * their mean score. Evidence points at `lit_` passages by id only (no cross-area foreign key).
 */
export const idea_Gaps = sqliteTable(
  'idea_gaps',
  {
    id: text('id').$type<GapId>().primaryKey(),
    kind: text('kind').$type<Gap['kind']>().notNull(),
    description: text('description').notNull(),
    evidence: text('evidence', { mode: 'json' }).$type<PassageId[]>().notNull(),
    proposedBy: text('proposed_by', { mode: 'json' }).$type<ModelRef>().notNull(),
    reviews: text('reviews', { mode: 'json' }).$type<GapReview[]>().notNull(),
    /** Mean review score, 1 to 5. Null until reviewed. */
    score: real('score'),
    /** The gap-finder job that proposed it. */
    jobId: text('job_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idea_gaps_job_idx').on(t.jobId)],
)

/** The idea debate's argument map for one gap. */
export const idea_Debates = sqliteTable('idea_debates', {
  gapId: text('gap_id').$type<GapId>().primaryKey(),
  map: text('map', { mode: 'json' }).$type<ArgumentMap>().notNull(),
  /** Paper titles the novelty checker found when it searched again. */
  priorWork: text('prior_work', { mode: 'json' }).$type<string[]>().notNull(),
  /** The novelty check. Null for a debate from before it was stored. */
  novelty: text('novelty', { mode: 'json' }).$type<Novelty>(),
  jobId: text('job_id').notNull(),
  createdAt: integer('created_at').notNull(),
})

/** The gap the researcher chose. One row at most: the newest choice wins. */
export const idea_Choice = sqliteTable('idea_choice', {
  id: text('id').primaryKey().$type<'chosen'>(),
  gapId: text('gap_id').$type<GapId>().notNull(),
  jobId: text('job_id').notNull(),
  chosenAt: integer('chosen_at').notNull(),
})
