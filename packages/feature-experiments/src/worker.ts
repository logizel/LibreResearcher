import type { FeatureModule } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { experimentsDemoJob } from './jobs/demo'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const experimentsModule: FeatureModule = {
  id: 'experiments',
  tablePrefix: 'exp_',
  jobs: [experimentsDemoJob],
  // TODO(P1): replace with exp_ tables
  providePorts: () => ({ runs: createFakePorts().runs }),
}
