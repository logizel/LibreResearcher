import type { FeatureModule } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { ideasDemoJob } from './jobs/demo'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const ideasModule: FeatureModule = {
  id: 'ideas',
  tablePrefix: 'idea_',
  jobs: [ideasDemoJob],
  // TODO(P3): replace with idea_ tables
  providePorts: () => ({ ideas: createFakePorts().ideas }),
}
