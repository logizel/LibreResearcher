import type { ModelAssignments, ProviderConfig } from '@libre/contracts'
import { generateText, Output, streamText } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createFakeModel,
  createModelRegistry,
  MissingKeyError,
  type ModelSettings,
  testProviderKey,
  UnassignedAgentError,
} from '../src/index'

const providers: ProviderConfig[] = [
  { id: 'oa', kind: 'openai', family: 'gpt' },
  { id: 'an', kind: 'anthropic', family: 'claude' },
  { id: 'ge', kind: 'google', family: 'gemini' },
  { id: 'local', kind: 'openai-compatible', baseURL: 'http://localhost:1234/v1', family: 'llama' },
]

const settings: ModelSettings = {
  providers,
  assignments: [
    { agentId: 'planner', models: [{ providerId: 'oa', modelId: 'gpt-x' }] },
    {
      agentId: 'claimChecker',
      models: [
        { providerId: 'oa', modelId: 'gpt-x' },
        { providerId: 'an', modelId: 'claude-y' },
      ],
    },
    { agentId: 'research', models: [{ providerId: 'ge', modelId: 'gem-z' }] },
    { agentId: 'drafting', models: [{ providerId: 'local', modelId: 'llama-q' }] },
  ],
}

const allKeys = (id: string) => `key-for-${id}`

describe('ModelSettings', () => {
  it('is the contracts ModelAssignments type', () => {
    const s: ModelAssignments = settings
    expect(s.providers).toHaveLength(4)
  })
})

describe('createModelRegistry', () => {
  it('resolves one model per ref for claimChecker', () => {
    const registry = createModelRegistry({ settings, getKey: allKeys })
    const resolved = registry.forAgent('claimChecker')
    expect(resolved).toHaveLength(2)
    expect(resolved.map((r) => r.ref)).toEqual(settings.assignments[1]?.models)
  })

  it('builds each provider kind with the right model id', () => {
    const registry = createModelRegistry({ settings, getKey: allKeys })
    const model = (agent: 'planner' | 'research' | 'drafting') => registry.forAgent(agent)[0]?.model
    expect(model('planner')).toMatchObject({
      modelId: 'gpt-x',
      provider: expect.stringContaining('openai'),
    })
    expect(registry.forAgent('claimChecker')[1]?.model).toMatchObject({
      modelId: 'claude-y',
      provider: expect.stringContaining('anthropic'),
    })
    expect(model('research')).toMatchObject({
      modelId: 'gem-z',
      provider: expect.stringContaining('google'),
    })
    expect(model('drafting')).toMatchObject({
      modelId: 'llama-q',
      provider: expect.stringContaining('local'),
    })
  })

  it('throws MissingKeyError naming provider', () => {
    const registry = createModelRegistry({
      settings,
      getKey: (id) => (id === 'an' ? null : 'k'),
    })
    const error = (() => {
      try {
        registry.forAgent('claimChecker')
      } catch (e) {
        return e
      }
    })()
    expect(error).toBeInstanceOf(MissingKeyError)
    expect((error as MissingKeyError).providerId).toBe('an')
    expect((error as MissingKeyError).message).toContain('an')
  })

  it('throws UnassignedAgentError', () => {
    const registry = createModelRegistry({ settings, getKey: allKeys })
    const error = (() => {
      try {
        registry.forAgent('mockReviewer')
      } catch (e) {
        return e
      }
    })()
    expect(error).toBeInstanceOf(UnassignedAgentError)
    expect((error as UnassignedAgentError).agentId).toBe('mockReviewer')
  })

  it('throws a clear error when an assignment names an unknown provider', () => {
    const registry = createModelRegistry({
      settings: {
        providers: [],
        assignments: [{ agentId: 'planner', models: [{ providerId: 'ghost', modelId: 'm' }] }],
      },
      getKey: allKeys,
    })
    expect(() => registry.forAgent('planner')).toThrow(/ghost/)
  })

  it('throws a clear error when an openai-compatible provider has no baseURL', () => {
    const registry = createModelRegistry({
      settings: {
        providers: [{ id: 'x', kind: 'openai-compatible', family: 'f' }],
        assignments: [{ agentId: 'planner', models: [{ providerId: 'x', modelId: 'm' }] }],
      },
      getKey: allKeys,
    })
    expect(() => registry.forAgent('planner')).toThrow(/baseURL/)
  })

  it('never puts the key in thrown errors', () => {
    const registry = createModelRegistry({
      settings: {
        providers: [{ id: 'x', kind: 'openai-compatible', family: 'f' }],
        assignments: [{ agentId: 'planner', models: [{ providerId: 'x', modelId: 'm' }] }],
      },
      getKey: () => 'sk-secret-999',
    })
    expect(() => registry.forAgent('planner')).toThrow(/baseURL/)
    try {
      registry.forAgent('planner')
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('sk-secret-999')
    }
  })

  it('fake registry returns scripted text via generateText', async () => {
    const registry = createModelRegistry({
      settings,
      getKey: () => null,
      fake: true,
      fakeScript: ['hello'],
    })
    const [first] = registry.forAgent('planner')
    expect(first?.ref).toEqual({ providerId: 'fake', modelId: 'fake' })
    const result = await generateText({ model: first?.model ?? 'unreachable', prompt: 'x' })
    expect(result.text).toBe('hello')
  })

  it('fake registry needs no keys, no settings, and gives claimChecker two models', () => {
    const registry = createModelRegistry({
      settings: { providers: [], assignments: [] },
      getKey: () => null,
      fake: true,
    })
    expect(registry.forAgent('planner')).toHaveLength(1)
    expect(registry.forAgent('claimChecker')).toHaveLength(2)
  })

  it('fake registry keeps script position across forAgent calls', async () => {
    const registry = createModelRegistry({
      settings,
      getKey: () => null,
      fake: true,
      fakeScript: ['one', 'two'],
    })
    const run = async () =>
      (await generateText({ model: registry.forAgent('planner')[0]?.model ?? 'x', prompt: 'p' }))
        .text
    expect(await run()).toBe('one')
    expect(await run()).toBe('two')
  })
})

describe('createFakeModel', () => {
  it('returns scripted responses in order, then the default', async () => {
    const model = createFakeModel(['a', 'b'])
    const texts: string[] = []
    for (let i = 0; i < 3; i++) texts.push((await generateText({ model, prompt: 'p' })).text)
    expect(texts).toEqual(['a', 'b', 'fake response'])
  })

  it('supports structured output with JSON text', async () => {
    const model = createFakeModel([JSON.stringify({ title: 'T', n: 2 })])
    const { output } = await generateText({
      model,
      prompt: 'p',
      output: Output.object({ schema: z.object({ title: z.string(), n: z.number() }) }),
    })
    expect(output).toEqual({ title: 'T', n: 2 })
  })

  it('streams scripted text', async () => {
    const result = streamText({ model: createFakeModel(['streamed']), prompt: 'p' })
    expect(await result.text).toBe('streamed')
  })
})

describe('testProviderKey', () => {
  const cfg: ProviderConfig = { id: 'oa', kind: 'openai', family: 'gpt' }
  const key = 'sk-test-123'

  const okResponse = () =>
    new Response(
      JSON.stringify({
        id: 'r',
        object: 'response',
        created_at: 1,
        model: 'gpt-x',
        status: 'completed',
        output: [
          {
            type: 'message',
            id: 'm',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'h', annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )

  it('returns ok when the provider answers, sending one token max and the key', async () => {
    const calls: { url: string; auth: string | null; body: string }[] = []
    const result = await testProviderKey(cfg, key, 'gpt-x', {
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          auth: new Headers(init?.headers).get('authorization'),
          body: String(init?.body),
        })
        return okResponse()
      },
    })
    expect(result).toEqual({ ok: true })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.auth).toBe(`Bearer ${key}`)
    expect(JSON.parse(calls[0]?.body ?? '{}').max_output_tokens).toBeLessThanOrEqual(16)
  })

  it('accepts an injected model instead of the network', async () => {
    expect(await testProviderKey(cfg, key, 'gpt-x', { model: createFakeModel(['ok']) })).toEqual({
      ok: true,
    })
  })

  it('redacts the key when the provider echoes it back', async () => {
    const result = await testProviderKey(cfg, key, 'gpt-x', {
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { message: `Incorrect API key provided: ${key}.` } }),
          {
            status: 401,
            headers: { 'content-type': 'application/json' },
          },
        ),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).not.toContain(key)
      expect(result.error).toContain('[redacted]')
    }
  })

  it('redacts a url-encoded key and keys echoed by thrown network errors', async () => {
    const odd = 'sk/te st+1&x'
    const result = await testProviderKey(cfg, odd, 'gpt-x', {
      fetch: async () => {
        throw new Error(`connect failed for ?key=${encodeURIComponent(odd)} and ${odd}`)
      },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).not.toContain(odd)
      expect(result.error).not.toContain(encodeURIComponent(odd))
    }
  })

  it('reports a failing injected model without leaking the key', async () => {
    const { MockLanguageModelV4 } = await import('ai/test')
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error(`bad key ${key}`)
      },
    })
    const result = await testProviderKey(cfg, key, 'gpt-x', { model })
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.error).not.toContain(key)
  })
})
