import { z } from 'zod'
import { ExperimentSetupSchema, RunSchema } from './experiments'
import { ArgumentMapSchema, GapSchema } from './ideas'
import {
  CitationSchema,
  EvidenceCellSchema,
  PaperSchema,
  PassageSchema,
  ScreeningDecisionSchema,
  SearchLogEntrySchema,
} from './literature'
import { ModelRefSchema } from './platform'
import { ResearchBriefSchema, SearchQuerySchema, SubQuestionSchema } from './project'
import {
  CheckResultSchema,
  ClaimSchema,
  ManuscriptSectionSchema,
  ReviewSchema,
  SectionVersionSchema,
} from './writing'

// One Input/Output pair per agent. They mirror the "Reads" / "Writes" columns of the agents table.

// 1. Planner
export const PlannerInputSchema = z.object({
  topic: z.string(),
  venue: z.string(),
  yearFrom: z.number().int(),
  yearTo: z.number().int(),
})
export type PlannerInput = z.infer<typeof PlannerInputSchema>
export const PlannerOutputSchema = z.object({
  brief: ResearchBriefSchema,
  subQuestions: z.array(SubQuestionSchema),
  queries: z.array(SearchQuerySchema),
})
export type PlannerOutput = z.infer<typeof PlannerOutputSchema>

// 2. Research agents (one per sub-question, in parallel)
export const ResearchInputSchema = z.object({
  subQuestion: SubQuestionSchema,
  queries: z.array(SearchQuerySchema),
})
export type ResearchInput = z.infer<typeof ResearchInputSchema>
export const ResearchOutputSchema = z.object({
  papers: z.array(PaperSchema),
  citations: z.array(CitationSchema),
  searchLog: z.array(SearchLogEntrySchema),
})
export type ResearchOutput = z.infer<typeof ResearchOutputSchema>

// 3. Screening
export const ScreeningInputSchema = z.object({ rankedPapers: z.array(PaperSchema) })
export type ScreeningInput = z.infer<typeof ScreeningInputSchema>
export const ScreeningOutputSchema = z.object({
  decisions: z.array(ScreeningDecisionSchema),
  evidence: z.array(EvidenceCellSchema),
})
export type ScreeningOutput = z.infer<typeof ScreeningOutputSchema>

// 4. Gap finder
export const GapFinderInputSchema = z.object({ evidence: z.array(EvidenceCellSchema) })
export type GapFinderInput = z.infer<typeof GapFinderInputSchema>
export const GapFinderOutputSchema = z.object({ gaps: z.array(GapSchema) })
export type GapFinderOutput = z.infer<typeof GapFinderOutputSchema>

// 5. Idea debate
export const IdeaDebateInputSchema = z.object({ gaps: z.array(GapSchema) })
export type IdeaDebateInput = z.infer<typeof IdeaDebateInputSchema>
export const IdeaDebateOutputSchema = z.object({ argumentMaps: z.array(ArgumentMapSchema) })
export type IdeaDebateOutput = z.infer<typeof IdeaDebateOutputSchema>

// 6. Experiment
export const ExperimentInputSchema = z.object({
  gap: GapSchema,
  setup: ExperimentSetupSchema,
})
export type ExperimentInput = z.infer<typeof ExperimentInputSchema>
export const ExperimentOutputSchema = z.object({ runs: z.array(RunSchema) })
export type ExperimentOutput = z.infer<typeof ExperimentOutputSchema>

// 7. Drafting
export const DraftingInputSchema = z.object({
  gap: GapSchema,
  evidence: z.array(EvidenceCellSchema),
  runs: z.array(RunSchema),
  venueStructure: z.array(z.object({ title: z.string(), required: z.boolean() })),
})
export type DraftingInput = z.infer<typeof DraftingInputSchema>
export const DraftingOutputSchema = z.object({
  sections: z.array(
    z.object({
      section: ManuscriptSectionSchema,
      version: SectionVersionSchema,
      claims: z.array(ClaimSchema),
    }),
  ),
})
export type DraftingOutput = z.infer<typeof DraftingOutputSchema>

// 8. Mock reviewers
export const MockReviewerInputSchema = z.object({
  draft: z.array(SectionVersionSchema),
  reviewCriteria: z.array(z.string()),
})
export type MockReviewerInput = z.infer<typeof MockReviewerInputSchema>
export const MockReviewerOutputSchema = z.object({ reviews: z.array(ReviewSchema) })
export type MockReviewerOutput = z.infer<typeof MockReviewerOutputSchema>

// Claim checker (a check, run on each of two models from different families)
export const ClaimCheckerInputSchema = z.object({
  claim: ClaimSchema,
  passages: z.array(PassageSchema),
})
export type ClaimCheckerInput = z.infer<typeof ClaimCheckerInputSchema>
export const ClaimCheckerOutputSchema = z.object({
  result: CheckResultSchema,
  verdicts: z.array(
    z.object({ model: ModelRefSchema, supports: z.boolean(), rationale: z.string() }),
  ),
})
export type ClaimCheckerOutput = z.infer<typeof ClaimCheckerOutputSchema>
