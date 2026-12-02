import type { IpcEventChannel, IpcInvokeChannel } from '@libre/contracts'

// Plain lists, so the preload does not have to bundle Zod. `satisfies` keeps them complete.
const invoke = {
  'project:create': true,
  'project:open': true,
  'project:pickDir': true,
  'project:recent': true,
  'project:current': true,
  'jobs:enqueue': true,
  'jobs:list': true,
  'jobs:cancel': true,
  'approvals:list': true,
  'approvals:respond': true,
  'audit:list': true,
  'keys:set': true,
  'keys:test': true,
  'keys:status': true,
  'settings:get': true,
  'settings:set': true,
} satisfies Record<IpcInvokeChannel, true>

const events = {
  'jobs:updated': true,
  'jobs:progress': true,
  'approvals:created': true,
  'approvals:updated': true,
} satisfies Record<IpcEventChannel, true>

export const INVOKE_CHANNELS = Object.keys(invoke) as IpcInvokeChannel[]
export const EVENT_CHANNELS = Object.keys(events) as IpcEventChannel[]
