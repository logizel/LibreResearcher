import { createHash } from 'node:crypto'
import { type GapId, GapIdSchema } from '@libre/contracts'

/**
 * A gap id that is the same every time for the same seed, such as `<jobId>:3`. A handler runs again
 * from the top after an approval, so its rows need ids that do not change.
 */
export function stableGapId(seed: string): GapId {
  const h = createHash('sha256').update(seed).digest('hex')
  const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
  return GapIdSchema.parse(`gap_${uuid}`)
}
