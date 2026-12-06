import type { FeatureUI } from '@libre/contracts'
import { Evidence } from './screens/Evidence'
import { Home } from './screens/Home'
import { Papers } from './screens/Papers'
import { Screening } from './screens/Screening'

// Renderer entry: runs in the browser page. Never import Node modules, `@libre/core`,
// `better-sqlite3` or drizzle from here or from anything it imports (test/renderer-safety.test.ts
// enforces this).
export const literatureUI: FeatureUI = {
  id: 'literature',
  nav: [{ label: 'Literature', path: '/literature' }],
  routes: [
    { path: '/literature', Component: Home },
    { path: '/literature/papers', Component: Papers },
    { path: '/literature/screening', Component: Screening },
    { path: '/literature/evidence', Component: Evidence },
  ],
}
