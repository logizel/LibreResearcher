import type { FeatureModule } from '@libre/contracts'
import { writingDemoJob } from './jobs/demo'
import { verifyClaimJob } from './jobs/verifyClaim'
import { writingQueries } from './queries/writing'
import { createWritingTools } from './tools/verify'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const writingModule: FeatureModule = {
  id: 'writing',
  tablePrefix: 'wr_',
  jobs: [writingDemoJob, verifyClaimJob],
  queries: writingQueries,
  tools: createWritingTools,
}
