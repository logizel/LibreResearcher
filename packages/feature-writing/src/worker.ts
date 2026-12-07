import type { FeatureModule } from '@libre/contracts'
import { draftJob } from './jobs/draft'
import { exportJob } from './jobs/export'
import { finalChecksJob } from './jobs/finalChecks'
import { reviewJob } from './jobs/review'
import { verifyClaimJob } from './jobs/verifyClaim'
import { zoteroJob } from './jobs/zotero'
import { submissionQueries } from './queries/submission'
import { writingQueries } from './queries/writing'
import { createWritingTools } from './tools/verify'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const writingModule: FeatureModule = {
  id: 'writing',
  tablePrefix: 'wr_',
  jobs: [draftJob, verifyClaimJob, reviewJob, finalChecksJob, exportJob, zoteroJob],
  queries: { ...writingQueries, ...submissionQueries },
  tools: createWritingTools,
}
