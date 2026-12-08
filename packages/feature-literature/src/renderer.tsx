import type { FeatureUI } from '@libre/contracts'
import { lazy } from 'react'
import { PlanApproval } from './approvals/PlanApproval'
import { ScreeningApproval } from './approvals/ScreeningApproval'
import { Chat } from './screens/Chat'
import { Evidence } from './screens/Evidence'
import { Home } from './screens/Home'
import { Papers } from './screens/Papers'
import { Screening } from './screens/Screening'

// PDF.js needs a browser page as soon as it is imported, so the viewer loads only when opened.
const PaperViewer = lazy(() => import('./screens/PaperViewer'))

// Renderer entry: runs in the browser page. Never import Node modules, `@libre/core`,
// `better-sqlite3` or drizzle from here or from anything it imports (test/renderer-safety.test.ts
// enforces this).
export const literatureUI: FeatureUI = {
  id: 'literature',
  nav: [
    { label: 'Literature', path: '/literature' },
    { label: 'Ask the library', path: '/literature/chat' },
  ],
  routes: [
    { path: '/literature', Component: Home },
    { path: '/literature/papers', Component: Papers },
    { path: '/literature/screening', Component: Screening },
    { path: '/literature/evidence', Component: Evidence },
    { path: '/literature/chat', Component: Chat },
    { path: '/literature/paper/:id', Component: PaperViewer },
  ],
  approvals: { plan: PlanApproval, screened_papers: ScreeningApproval },
}
