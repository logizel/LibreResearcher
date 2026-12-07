import type { PlannerInput, PlannerOutput, ResearchBrief } from '@libre/contracts'
import { desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { lit_Plans } from './schema'

export interface SavePlanInput {
  jobId: string
  input: PlannerInput
  output: PlannerOutput
  approved: boolean
}

/** Insert the planner's answer, or replace it when the job runs again after the approval. */
export function savePlan(db: BetterSQLite3Database, plan: SavePlanInput): void {
  const now = Date.now()
  const values = {
    jobId: plan.jobId,
    topic: plan.input.topic,
    venue: plan.input.venue,
    yearFrom: plan.input.yearFrom,
    yearTo: plan.input.yearTo,
    brief: plan.output.brief,
    subQuestions: plan.output.subQuestions,
    queries: plan.output.queries,
    approved: plan.approved,
    createdAt: now,
    updatedAt: now,
  }
  db.insert(lit_Plans)
    .values(values)
    .onConflictDoUpdate({
      target: lit_Plans.jobId,
      set: {
        topic: values.topic,
        venue: values.venue,
        yearFrom: values.yearFrom,
        yearTo: values.yearTo,
        brief: values.brief,
        subQuestions: values.subQuestions,
        queries: values.queries,
        approved: values.approved,
        updatedAt: now,
      },
    })
    .run()
}

/** The research brief of the newest approved plan, or null before any plan is approved. */
export function latestApprovedBrief(db: BetterSQLite3Database): ResearchBrief | null {
  const row = db
    .select({ brief: lit_Plans.brief })
    .from(lit_Plans)
    .where(eq(lit_Plans.approved, true))
    .orderBy(desc(lit_Plans.updatedAt))
    .get()
  return row?.brief ?? null
}

/** The years of the newest approved plan, or null before any plan is approved. */
export function latestApprovedPlan(
  db: BetterSQLite3Database,
): { yearFrom: number; yearTo: number } | null {
  const row = db
    .select({ yearFrom: lit_Plans.yearFrom, yearTo: lit_Plans.yearTo })
    .from(lit_Plans)
    .where(eq(lit_Plans.approved, true))
    .orderBy(desc(lit_Plans.updatedAt))
    .get()
  return row ?? null
}
