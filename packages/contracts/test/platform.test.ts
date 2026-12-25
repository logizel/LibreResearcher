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

  // A gateway serves models of many makers under one key, and names the maker first in each id.
  describe('two models of one gateway', () => {
    const pair = (baseURL: string, a: string, b: string) =>
      ModelAssignmentsSchema.safeParse({
        providers: [{ id: 'g', kind: 'openai-compatible', baseURL, family: 'gateway' }],
        assignments: [
          {
            agentId: 'claimChecker',
            models: [
              { providerId: 'g', modelId: a },
              { providerId: 'g', modelId: b },
            ],
          },
        ],
      }).success
    const KILO = 'https://api.kilo.ai/api/gateway'

    it('accepts models of two makers', () => {
      expect(pair(KILO, 'nvidia/nemotron:free', 'prime-intellect/intellect-4:free')).toBe(true)
      expect(pair('https://openrouter.ai/api/v1', 'openai/gpt-oss', 'qwen/qwen3')).toBe(true)
    })

    it('rejects two models of one maker, also behind a "latest" alias', () => {
      expect(pair(KILO, 'nvidia/nemotron-a', 'nvidia/nemotron-b')).toBe(false)
      expect(pair(KILO, 'recursive/flint-v1.1', '~Recursive/flint-latest')).toBe(false)
    })

    it('rejects a model whose maker is not known', () => {
      expect(pair(KILO, 'nvidia/nemotron', 'kilo-auto/free')).toBe(false)
      expect(pair(KILO, 'nvidia/nemotron', 'openrouter/free')).toBe(false)
      expect(pair(KILO, 'nvidia/nemotron', 'stealth/glyph-cluster')).toBe(false)
      expect(pair(KILO, 'nvidia/nemotron', 'some-model')).toBe(false)
    })

    it('trusts maker names only on known gateways', () => {
      expect(pair('http://localhost:1234/v1', 'community/qwen3', 'qwen/qwen3')).toBe(false)
      expect(pair('https://kilo.ai.example.com/v1', 'a/x', 'b/y')).toBe(false)
      expect(pair('not a url', 'a/x', 'b/y')).toBe(false)
    })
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
