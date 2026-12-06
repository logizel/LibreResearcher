import type { FeatureModule } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'

// Worker entry: runs in the background Node process. May use `@libre/core` and the database.
export const literatureModule: FeatureModule = {
  id: 'literature',
  tablePrefix: 'lit_',
  jobs: [],
  // TODO(P2): replace with the real ports as their chunks land.
  providePorts: () => {
    const fake = createFakePorts()
    return {
      passages: fake.passages,
      papers: fake.papers,
      evidence: fake.evidence,
      search: fake.search,
      embed: fake.embed,
    }
  },
}
