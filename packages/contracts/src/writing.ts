import { z } from 'zod'
import { ClaimIdSchema, PassageIdSchema, ProofIdSchema, RunIdSchema, SectionIdSchema } from './ids'

export const ClaimSchema = z.object({
  id: ClaimIdSchema,
  sectionId: SectionIdSchema,
  text: z.string(),
  passageIds: z.array(PassageIdSchema),
  runIds: z.array(RunIdSchema),
  /**
   * Theorems whose machine-checked proofs back the claim. Lean's kernel, not a model, decides that
   * a proof holds. Left out by a claim that cites none.
   */
  proofIds: z.array(ProofIdSchema).optional(),
  status: z.enum(['unchecked', 'supported', 'unsure', 'failed']),
})
export type Claim = z.infer<typeof ClaimSchema>

export const ManuscriptSectionSchema = z.object({
  id: SectionIdSchema,
  title: z.string(),
  order: z.number().int(),
})
export type ManuscriptSection = z.infer<typeof ManuscriptSectionSchema>

export const SectionVersionSchema = z.object({
  sectionId: SectionIdSchema,
  version: z.number().int(),
  /** TipTap/ProseMirror JSON document. */
  doc: z.unknown(),
  createdAt: z.number(),
})
export type SectionVersion = z.infer<typeof SectionVersionSchema>

export const CheckResultSchema = z.object({
  claimId: ClaimIdSchema.nullable(),
  check: z.enum(['claim', 'quote', 'numbers', 'doi', 'similarity', 'venue']),
  ok: z.boolean(),
  detail: z.string(),
})
export type CheckResult = z.infer<typeof CheckResultSchema>

export const ReviewSchema = z.object({
  reviewer: z.string(),
  isAreaChair: z.boolean(),
  points: z.array(
    z.object({ text: z.string(), sendTo: z.enum(['research', 'experiment', 'drafting']) }),
  ),
})
export type Review = z.infer<typeof ReviewSchema>
