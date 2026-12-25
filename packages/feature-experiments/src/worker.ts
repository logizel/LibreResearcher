import type { FeatureModule } from '@libre/contracts'
import { createExperimentJob, createStartJob } from './jobs/experiment'
import { createInstallDockerJob } from './jobs/installDocker'
import { createProveJob } from './jobs/prove'
import { createPorts } from './ports'
import { queries } from './queries'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const experimentsModule: FeatureModule = {
  id: 'experiments',
  tablePrefix: 'exp_',
  jobs: [createStartJob(), createExperimentJob(), createInstallDockerJob(), createProveJob()],
  queries,
  providePorts: createPorts,
}
