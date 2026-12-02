import type { FeatureModule } from '@libre/contracts'
import { ideasDemoJob } from './jobs/demo'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const ideasModule: FeatureModule = {
  id: 'ideas',
  tablePrefix: 'idea_',
  jobs: [ideasDemoJob],
}
