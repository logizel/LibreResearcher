import type { FeatureUI } from '@libre/contracts'
import { Home } from './screens/Home'

// Renderer entry: runs in the browser page. Never import Node modules, `@libre/core`,
// `better-sqlite3` or drizzle from here or from anything it imports (test/renderer-safety.test.ts
// enforces this).
export const writingUI: FeatureUI = {
  id: 'writing',
  nav: [{ label: 'Writing', path: '/writing' }],
  routes: [{ path: '/writing', Component: Home }],
  // Delete this line together with the demo job.
  demo: { label: 'Writing', type: 'writing.demo', input: { label: 'demo' } },
}
