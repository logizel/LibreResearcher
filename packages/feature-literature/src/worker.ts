import type { FeatureModule } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { planJob } from './jobs/plan'
import { createResearchJob, type ResearchDeps } from './jobs/research'
import { createPorts } from './ports'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.

export interface LiteratureModuleDeps {
  /** Tests pass fake source clients here; the app uses the real ones. */
  research?: ResearchDeps
}

export function createLiteratureModule(deps: LiteratureModuleDeps = {}): FeatureModule {
  return {
    id: 'literature',
    tablePrefix: 'lit_',
    jobs: [planJob, createResearchJob(deps.research)],
    // TODO(P2): replace the remaining fakes as their chunks land.
    providePorts: (ctx) => {
      const fake = createFakePorts()
      return {
        ...createPorts(ctx),
        passages: fake.passages,
        evidence: fake.evidence,
        embed: fake.embed,
      }
    },
  }
}

export const literatureModule = createLiteratureModule()
