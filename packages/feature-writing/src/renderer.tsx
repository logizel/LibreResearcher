import type { FeatureUI } from '@libre/contracts'
import { ActOnPoints, SignOff } from './approvals/WritingApprovals'
import { Home } from './screens/Home'
import { Reviews } from './screens/Reviews'
import { Submission } from './screens/Submission'

// Renderer entry: runs in the browser page. Never import Node modules, `@libre/core`,
// `better-sqlite3` or drizzle from here or from anything it imports (test/renderer-safety.test.ts
// enforces this).
export const writingUI: FeatureUI = {
  id: 'writing',
  nav: [
    { label: 'Writing', path: '/writing' },
    { label: 'Submission', path: '/writing/submission' },
  ],
  routes: [
    { path: '/writing', Component: Home },
    { path: '/writing/reviews', Component: Reviews },
    { path: '/writing/submission', Component: Submission },
  ],
  approvals: { generic: ActOnPoints, submission: SignOff },
}
