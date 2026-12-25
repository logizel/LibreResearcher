import type { FeatureUI } from '@libre/contracts'
import { SetupReview } from './approvals/SetupReview'
import { StatementReview } from './approvals/StatementReview'
import { Home } from './screens/Home'

// Renderer entry: runs in the browser page. Never import Node modules, `@libre/core`,
// `better-sqlite3` or drizzle from here or from anything it imports (test/renderer-safety.test.ts
// enforces this).
export const experimentsUI: FeatureUI = {
  id: 'experiments',
  nav: [{ label: 'Experiments', path: '/experiments' }],
  routes: [{ path: '/experiments', Component: Home }],
  approvals: { experiment_setup: SetupReview, theorem: StatementReview },
}
