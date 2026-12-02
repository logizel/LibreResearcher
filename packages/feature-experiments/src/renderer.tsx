import type { FeatureUI } from '@libre/contracts'
import { Home } from './screens/Home'

// Renderer entry: runs in the browser page. Never import Node modules, `@libre/core`,
// `better-sqlite3` or drizzle from here or from anything it imports (test/renderer-safety.test.ts
// enforces this).
export const experimentsUI: FeatureUI = {
  id: 'experiments',
  nav: [{ label: 'Experiments', path: '/experiments' }],
  routes: [{ path: '/experiments', Component: Home }],
  // Delete this line together with the demo job.
  demo: { label: 'Experiments', type: 'experiments.demo', input: { label: 'demo' } },
}
