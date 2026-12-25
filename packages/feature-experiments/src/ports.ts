import { type BaseContext, GapIdSchema, type Ports, type Run } from '@libre/contracts'
import { getProof, listProofRows, toProof } from './db/proofs'
import { getRunRow, getSetup, listAllRuns, type RunRow, toRun } from './db/store'
import { describeSetup } from './describe'
import { SetupProposalSchema } from './protocol'

/** The real runs port: every run of every setup, oldest first, with failed runs marked not kept. */
export function createPorts(base: BaseContext): Partial<Ports> {
  /** Runs with their gap and how their experiment was set up. An unreadable old proposal leaves it out. */
  const withSetups = (rows: RunRow[]): Run[] => {
    const setups = new Map<string, Run['setup']>()
    const gaps = new Map<string, Run['gapId']>()
    for (const id of new Set(rows.map((r) => r.setupId))) {
      const row = getSetup(base.db, id)
      if (row) gaps.set(id, GapIdSchema.parse(row.gapId))
      const proposal = SetupProposalSchema.safeParse(row?.proposal)
      if (row && proposal.success) setups.set(id, describeSetup(proposal.data, row))
    }
    return rows.map((row) => {
      const setup = setups.get(row.setupId)
      const gapId = gaps.get(row.setupId)
      return { ...toRun(row), ...(gapId ? { gapId } : {}), ...(setup ? { setup } : {}) }
    })
  }
  return {
    runs: {
      async getRun(id) {
        const row = getRunRow(base.db, id)
        return row ? (withSetups([row])[0] ?? null) : null
      },
      async listRuns() {
        return withSetups(listAllRuns(base.db))
      },
      async getProof(id) {
        const row = getProof(base.db, id)
        return row ? toProof(row) : null
      },
      async listProofs() {
        return listProofRows(base.db).map(toProof)
      },
    },
  }
}
