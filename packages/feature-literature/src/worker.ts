import type { FeatureModule } from '@libre/contracts'
import { chatJob } from './jobs/chat'
import { createEvidenceJob, type EvidenceDeps } from './jobs/evidence'
import { createFollowJob, type FollowDeps } from './jobs/followCitations'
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
  /** Tests pass fake PDF tools and embedders here; the app uses the real ones. */
  process?: ProcessDeps
  /** Tests pass a fixed ranker here; the app learns from the researcher's decisions. */
  screening?: ScreeningDeps
  /** Tests pass fake citation sources here. */
  follow?: FollowDeps
  /** Tests pass a fake embedder here, for the abstracts of papers without a PDF. */
  evidence?: EvidenceDeps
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
      createFollowJob(deps.follow),
      createEvidenceJob(deps.evidence ?? { embedder: deps.process?.embedder }),
      importPapersJob,
      chatJob,
    ],
    queries: literatureQueries,
    providePorts: (ctx) => createPorts(ctx),
  }
}

export const literatureModule = createLiteratureModule()
