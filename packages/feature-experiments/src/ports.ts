import type { BaseContext, Ports } from '@libre/contracts'
import { getRunRow, listAllRuns, toRun } from './db/store'

/** The real runs port: every run of every setup, oldest first, with failed runs marked not kept. */
export function createPorts(base: BaseContext): Partial<Ports> {
  return {
    runs: {
      async getRun(id) {
        const row = getRunRow(base.db, id)
        return row ? toRun(row) : null
      },
      async listRuns() {
        return listAllRuns(base.db).map(toRun)
      },
    },
  }
}
