import type { IpcEventChannel, IpcInvokeChannel } from './ipc'

// Plain lists of every channel, imported as `@libre/contracts/channels`. No Zod in this file: the
// preload bundles it. The compiler complains if a channel of `ipc.ts` is missing here.

const invoke: Record<IpcInvokeChannel, true> = {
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
  'jobs:progressLog': true,
  'feature:call': true,
  'keys:set': true,
  'keys:test': true,
  'keys:models': true,
  'keys:status': true,
  'secrets:set': true,
  'secrets:delete': true,
  'secrets:status': true,
  'settings:get': true,
  'settings:set': true,
}

const events: Record<IpcEventChannel, true> = {
  'project:changed': true,
  'jobs:updated': true,
  'jobs:progress': true,
  'approvals:created': true,
  'approvals:updated': true,
  'data:changed': true,
}

export const INVOKE_CHANNELS = Object.keys(invoke) as IpcInvokeChannel[]
export const EVENT_CHANNELS = Object.keys(events) as IpcEventChannel[]
