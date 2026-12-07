import type { FeatureModule } from '@libre/contracts'
import { debateJob } from './jobs/debate'
import { findGapsJob } from './jobs/findGaps'
import { createPorts } from './ports'
import { ideasQueries } from './queries'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const ideasModule: FeatureModule = {
  id: 'ideas',
  tablePrefix: 'idea_',
  jobs: [findGapsJob, debateJob],
  queries: ideasQueries,
  providePorts: (ctx) => createPorts(ctx),
}
