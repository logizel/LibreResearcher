import { describe, expect, it } from 'vitest'
import { ApprovalSchema, ModelAssignmentsSchema } from '../src'

const providers = [
  { id: 'oa', kind: 'openai', family: 'gpt' },
  { id: 'oa2', kind: 'openai-compatible', baseURL: 'http://localhost:1234/v1', family: 'gpt' },
  { id: 'an', kind: 'anthropic', family: 'claude' },
]

describe('ModelAssignmentsSchema', () => {
  it('rejects a claimChecker whose two models share a family', () => {
    const cfg = {
      providers,
      assignments: [
        {
          agentId: 'claimChecker',
          models: [
            { providerId: 'oa', modelId: 'a' },
            { providerId: 'oa2', modelId: 'b' },
          ],
        },
      ],
    }
    expect(ModelAssignmentsSchema.safeParse(cfg).success).toBe(false)
  })

  it('accepts a claimChecker with two different families', () => {
    const cfg = {
      providers,
      assignments: [
        {
          agentId: 'claimChecker',
          models: [
            { providerId: 'oa', modelId: 'a' },
            { providerId: 'an', modelId: 'b' },
          ],
        },
      ],
    }
    expect(ModelAssignmentsSchema.safeParse(cfg).success).toBe(true)
  })

  it('rejects a claimChecker with other than exactly two models', () => {
    const one = {
      providers,
      assignments: [{ agentId: 'claimChecker', models: [{ providerId: 'oa', modelId: 'a' }] }],
    }
    expect(ModelAssignmentsSchema.safeParse(one).success).toBe(false)
  })

  it('rejects a claimChecker model that references an unknown provider', () => {
    const cfg = {
      providers,
      assignments: [
        {
          agentId: 'claimChecker',
          models: [
            { providerId: 'oa', modelId: 'a' },
            { providerId: 'missing', modelId: 'b' },
          ],
        },
      ],
    }
    expect(ModelAssignmentsSchema.safeParse(cfg).success).toBe(false)
  })

  it('requires at least one gapFinder model', () => {
    const none = { providers, assignments: [{ agentId: 'gapFinder', models: [] }] }
    const some = {
      providers,
      assignments: [{ agentId: 'gapFinder', models: [{ providerId: 'oa', modelId: 'a' }] }],
    }
    expect(ModelAssignmentsSchema.safeParse(none).success).toBe(false)
    expect(ModelAssignmentsSchema.safeParse(some).success).toBe(true)
  })

  it('accepts an empty configuration', () => {
    expect(ModelAssignmentsSchema.safeParse({ providers: [], assignments: [] }).success).toBe(true)
  })

  it('rejects two assignments for the same agent', () => {
    const a = { agentId: 'planner', models: [{ providerId: 'oa', modelId: 'a' }] }
    expect(ModelAssignmentsSchema.safeParse({ providers, assignments: [a, a] }).success).toBe(false)
  })

  it('rejects any agent assigned a model from an unknown provider', () => {
    const cfg = {
      providers,
      assignments: [{ agentId: 'planner', models: [{ providerId: 'missing', modelId: 'a' }] }],
    }
    expect(ModelAssignmentsSchema.safeParse(cfg).success).toBe(false)
  })
})

describe('ApprovalSchema', () => {
  it('accepts unknown payloads', () => {
    const a = {
      id: 'apr_00000000-0000-4000-8000-000000000001',
      jobId: 'job_00000000-0000-4000-8000-000000000001',
      key: 'plan',
      kind: 'plan',
      payload: { anything: 1 },
      status: 'pending',
      response: null,
      createdAt: 1,
      respondedAt: null,
    }
    expect(ApprovalSchema.safeParse(a).success).toBe(true)
  })
})
