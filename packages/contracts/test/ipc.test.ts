import { describe, expect, it } from 'vitest'
import {
  type IpcInvoke,
  IpcRequestSchemas,
  KeyTestRequestSchema,
  newId,
  ProjectPickDirResultSchema,
  RecentProjectSchema,
} from '../src'

const CHANNELS = [
  'project:create',
  'project:open',
  'project:pickDir',
  'project:recent',
  'project:current',
  'jobs:enqueue',
  'jobs:list',
  'jobs:cancel',
  'approvals:list',
  'approvals:respond',
  'audit:list',
  'keys:set',
  'keys:test',
  'keys:status',
  'settings:get',
  'settings:set',
] satisfies (keyof IpcInvoke)[]

describe('IpcRequestSchemas', () => {
  it('has one request schema per channel', () => {
    expect(Object.keys(IpcRequestSchemas).sort()).toEqual([...CHANNELS].sort())
  })

  it.each([
    'project:pickDir',
    'project:recent',
    'project:current',
    'jobs:list',
    'approvals:list',
    'audit:list',
    'keys:status',
    'settings:get',
  ] as const)('%s takes no argument', (channel) => {
    expect(IpcRequestSchemas[channel].safeParse(undefined).success).toBe(true)
    expect(IpcRequestSchemas[channel].safeParse({ surprise: 1 }).success).toBe(false)
  })

  it('validates request bodies', () => {
    expect(IpcRequestSchemas['project:open'].safeParse({ dir: 3 }).success).toBe(false)
    expect(IpcRequestSchemas['jobs:cancel'].safeParse(newId('job')).success).toBe(true)
    expect(IpcRequestSchemas['jobs:cancel'].safeParse('nope').success).toBe(false)
  })
})

describe('R9 schemas', () => {
  it('keys:test needs a provider and a model', () => {
    expect(KeyTestRequestSchema.safeParse({ providerId: 'p', modelId: 'm' }).success).toBe(true)
    expect(KeyTestRequestSchema.safeParse({ providerId: 'p' }).success).toBe(false)
    expect(KeyTestRequestSchema.safeParse('p').success).toBe(false)
  })

  it('a recent project is a folder and a name', () => {
    expect(RecentProjectSchema.parse({ dir: '/a', name: 'A' })).toEqual({ dir: '/a', name: 'A' })
    expect(RecentProjectSchema.safeParse({ dir: '/a' }).success).toBe(false)
  })

  it('picking a folder gives a path, or null when cancelled', () => {
    expect(ProjectPickDirResultSchema.parse('/a')).toBe('/a')
    expect(ProjectPickDirResultSchema.parse(null)).toBeNull()
  })
})
