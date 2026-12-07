import type { BaseContext, Ports } from '@libre/contracts'
import { chosenGapId, getStoredGaps, listStoredGaps, toGap } from './db/store'

/** The real ideas port, read by experiments and writing. Reviews and scores stay inside ideas. */
export function createPorts(base: BaseContext): Partial<Ports> {
  return {
    ideas: {
      async getChosenGap() {
        const id = chosenGapId(base.db)
        const [gap] = id ? getStoredGaps(base.db, [id]) : []
        return gap ? toGap(gap) : null
      },
      async listGaps() {
        return listStoredGaps(base.db).map(toGap)
      },
    },
  }
}
