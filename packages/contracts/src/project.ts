import { z } from 'zod'
import { ProjectIdSchema } from './ids'

export const ProjectSchema = z.object({
  id: ProjectIdSchema,
  name: z.string(),
  topic: z.string(),
  venue: z.string(),
  yearFrom: z.number().int(),
  yearTo: z.number().int(),
  createdAt: z.number(),
})
export type Project = z.infer<typeof ProjectSchema>

export const ResearchBriefSchema = z.object({
  summary: z.string(),
  inclusionCriteria: z.array(z.string()),
  exclusionCriteria: z.array(z.string()),
})
export type ResearchBrief = z.infer<typeof ResearchBriefSchema>

export const SubQuestionSchema = z.object({ id: z.string(), text: z.string() })
export type SubQuestion = z.infer<typeof SubQuestionSchema>

export const SearchQuerySchema = z.object({
  subQuestionId: z.string(),
  text: z.string(),
  synonyms: z.array(z.string()),
})
export type SearchQuery = z.infer<typeof SearchQuerySchema>
