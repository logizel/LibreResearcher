import { z } from 'zod'

export const ID_PREFIXES = [
  'prj',
  'pap',
  'pas',
  'clm',
  'run',
  'job',
  'apr',
  'gap',
  'sec',
  'prf',
] as const
export type IdPrefix = (typeof ID_PREFIXES)[number]

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

function idSchema<P extends IdPrefix>(prefix: P) {
  return z.string().regex(new RegExp(`^${prefix}_${UUID}$`, 'i'), `expected ${prefix}_<uuid>`)
}

export const ProjectIdSchema = idSchema('prj').brand<'ProjectId'>()
export const PaperIdSchema = idSchema('pap').brand<'PaperId'>()
export const PassageIdSchema = idSchema('pas').brand<'PassageId'>()
export const ClaimIdSchema = idSchema('clm').brand<'ClaimId'>()
export const RunIdSchema = idSchema('run').brand<'RunId'>()
export const JobIdSchema = idSchema('job').brand<'JobId'>()
export const ApprovalIdSchema = idSchema('apr').brand<'ApprovalId'>()
export const GapIdSchema = idSchema('gap').brand<'GapId'>()
export const SectionIdSchema = idSchema('sec').brand<'SectionId'>()
export const ProofIdSchema = idSchema('prf').brand<'ProofId'>()

export type ProjectId = z.infer<typeof ProjectIdSchema>
export type PaperId = z.infer<typeof PaperIdSchema>
export type PassageId = z.infer<typeof PassageIdSchema>
export type ClaimId = z.infer<typeof ClaimIdSchema>
export type RunId = z.infer<typeof RunIdSchema>
export type JobId = z.infer<typeof JobIdSchema>
export type ApprovalId = z.infer<typeof ApprovalIdSchema>
export type GapId = z.infer<typeof GapIdSchema>
export type SectionId = z.infer<typeof SectionIdSchema>
export type ProofId = z.infer<typeof ProofIdSchema>

/** Returns `<prefix>_<uuid>`. Validate or brand it with the matching `*IdSchema`. */
export function newId<P extends IdPrefix>(prefix: P): string {
  return `${prefix}_${crypto.randomUUID()}`
}
