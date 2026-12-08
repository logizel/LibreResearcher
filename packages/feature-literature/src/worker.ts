import type { FeatureModule } from '@libre/contracts'
import { chatJob } from './jobs/chat'
import { createExtractJob } from './jobs/extract'
import { importPapersJob } from './jobs/importPapers'
import { planJob } from './jobs/plan'
import { createProcessJob, type ProcessDeps } from './jobs/process'
import { createResearchJob, type ResearchDeps } from './jobs/research'
import { createScreenJob, type ScreeningDeps } from './jobs/screen'
import { createPorts } from './ports'
import { literatureQueries } from './queries'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.

export interface LiteratureModuleDeps {
  /** Tests pass fake source clients here; the app uses the real ones. */
  research?: ResearchDeps
  /** Tests pass fake PDF tools and embedders here; the app uses the real ones. Evidence
   * extraction reads PDFs with the same tools. */
  process?: ProcessDeps
  /** Tests pass a fixed ranker here; the app learns from the researcher's decisions. */
  screening?: ScreeningDeps
}

export function createLiteratureModule(deps: LiteratureModuleDeps = {}): FeatureModule {
  return {
    id: 'literature',
    tablePrefix: 'lit_',
    jobs: [
      planJob,
      createResearchJob(deps.research),
      createProcessJob(deps.process),
      createScreenJob(deps.screening),
      createExtractJob(deps.process),
      importPapersJob,
      chatJob,
    ],
    queries: literatureQueries,
    providePorts: (ctx) => createPorts(ctx),
  }
}

export const literatureModule = createLiteratureModule()
