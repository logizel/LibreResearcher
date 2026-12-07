import { createHash } from 'node:crypto'
import { type ClaimId, ClaimIdSchema, type SectionId, SectionIdSchema } from '@libre/contracts'

function stableUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** An id that is the same every time for the same seed, so a job that runs again keeps its rows. */
export const stableClaimId = (seed: string): ClaimId =>
  ClaimIdSchema.parse(`clm_${stableUuid(seed)}`)

export const stableSectionId = (seed: string): SectionId =>
  SectionIdSchema.parse(`sec_${stableUuid(seed)}`)
