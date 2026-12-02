import { describe, expect, it } from 'vitest'
import {
  ApprovalResponseSchema,
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  IpcRequestSchemas,
  KeySetRequestSchema,
  KeySetResultSchema,
  KeyTestRequestSchema,
  newId,
  ProjectPickDirResultSchema,
  RecentProjectSchema,
} from '../src'

describe('IpcRequestSchemas', () => {
  it('every channel is in the plain list and has a request schema', () => {
    expect([...INVOKE_CHANNELS].sort()).toEqual(Object.keys(IpcRequestSchemas).sort())
    expect(INVOKE_CHANNELS).toEqual(expect.arrayContaining(['project:open', 'feature:call']))
    expect(EVENT_CHANNELS).toEqual(expect.arrayContaining(['jobs:updated', 'data:changed']))
  })

  it.each([
    'project:pickDir',
    'project:recent',
    'project:current',
    'jobs:list',
    'approvals:list',
    'audit:list',
    'keys:status',
    'secrets:status',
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

  it('feature:call needs a known module; the input may be left out', () => {
    const parse = (v: unknown) => IpcRequestSchemas['feature:call'].safeParse(v).success
    expect(parse({ module: 'ideas', name: 'list' })).toBe(true)
    expect(parse({ module: 'ideas', name: 'list', input: { a: 1 } })).toBe(true)
    expect(parse({ module: 'nope', name: 'list' })).toBe(false)
    expect(parse({ module: 'ideas' })).toBe(false)
  })

  it('secrets:set accepts only the known source keys', () => {
    const parse = (v: unknown) => IpcRequestSchemas['secrets:set'].safeParse(v).success
    expect(parse({ id: 'core', key: 'k' })).toBe(true)
    expect(parse({ id: 'my-openai', key: 'k' })).toBe(false)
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

describe('ApprovalResponse', () => {
  it('requires a value only for edits', () => {
    const id = 'apr_00000000-0000-4000-8000-000000000001'
    const parse = (v: object) => ApprovalResponseSchema.safeParse({ id, ...v }).success
    expect(parse({ decision: 'edited' })).toBe(false)
    expect(parse({ decision: 'edited', value: { a: 1 } })).toBe(true)
    expect(parse({ decision: 'approved' })).toBe(true)
    expect(parse({ decision: 'rejected', reason: 'no' })).toBe(true)
  })
})

describe('key schemas', () => {
  it('KeySetRequest allowWeak is optional and must be a boolean', () => {
    const parse = (v: object) =>
      KeySetRequestSchema.safeParse({ providerId: 'p', key: 'k', ...v }).success
    expect(parse({})).toBe(true)
    expect(parse({ allowWeak: true })).toBe(true)
    expect(parse({ allowWeak: 'yes' })).toBe(false)
  })

  it('KeySetResult needs stored and only allows the weak_backend warning', () => {
    const parse = (v: object) => KeySetResultSchema.safeParse(v).success
    expect(parse({ stored: true })).toBe(true)
    expect(parse({ stored: false, warning: 'weak_backend' })).toBe(true)
    expect(parse({ warning: 'weak_backend' })).toBe(false)
    expect(parse({ stored: true, warning: 'other' })).toBe(false)
  })
})
