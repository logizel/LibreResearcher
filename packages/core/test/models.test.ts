import type { ModelAssignments, ProviderConfig } from '@libre/contracts'
import { generateText, Output, streamText } from 'ai'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  cleanModelText,
  createFakeModel,
  createModelRegistry,
  listProviderModels,
  MissingKeyError,
  type ModelSettings,
  testProviderKey,
  UnassignedAgentError,
} from '../src/index'
import { jsonHint } from '../src/models/registry'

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
    expect(JSON.parse(calls[0]?.body ?? '{}').max_output_tokens).toBe(16)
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

  const echo401 = (text: string) => async () =>
    new Response(
      JSON.stringify({
        type: 'error',
        error: {
          code: 401,
          status: 'UNAUTHENTICATED',
          type: 'authentication_error',
          message: `Incorrect API key provided: ${text}.`,
        },
      }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    )

  it('redacts a key that has surrounding whitespace, for every provider kind', async () => {
    const kinds: ProviderConfig[] = [
      cfg,
      { id: 'ge', kind: 'google', family: 'gemini' },
      { id: 'an', kind: 'anthropic', family: 'claude' },
      { id: 'local', kind: 'openai-compatible', baseURL: 'http://localhost:1234/v1', family: 'l' },
    ]
    for (const c of kinds) {
      const result = await testProviderKey(c, 'sk-test-ABCDEF123\n', 'm', {
        fetch: echo401('sk-test-ABCDEF123'),
      })
      expect(result.ok, c.kind).toBe(false)
      if (!result.ok) {
        expect(result.error).not.toContain('sk-test-ABCDEF123')
        expect(result.error, c.kind).toContain('[redacted]')
      }
    }
  })

  it('sends the trimmed key', async () => {
    let auth: string | null = null
    await testProviderKey(cfg, '  sk-test-123\n', 'gpt-x', {
      fetch: async (_url, init) => {
        auth = new Headers(init?.headers).get('authorization')
        return okResponse()
      },
    })
    expect(auth).toBe('Bearer sk-test-123')
  })

  it('rejects a blank key without calling the provider', async () => {
    let called = false
    const result = await testProviderKey(cfg, ' \n', 'gpt-x', {
      fetch: async () => {
        called = true
        return okResponse()
      },
    })
    expect(called).toBe(false)
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/empty/i) })
  })

  it('never returns an empty error: falls back to the HTTP status, then a generic message', async () => {
    const status = await testProviderKey(cfg, key, 'gpt-x', {
      fetch: async () => new Response('', { status: 503, statusText: '' }),
    })
    expect(status.ok).toBe(false)
    if (!status.ok) expect(status.error.trim()).not.toBe('')

    const { MockLanguageModelV4 } = await import('ai/test')
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error('')
      },
    })
    expect(await testProviderKey(cfg, key, 'gpt-x', { model })).toEqual({
      ok: false,
      error: 'Key test failed',
    })
    const onlyKey = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error(key)
      },
    })
    const redactedOnly = await testProviderKey(cfg, key, 'gpt-x', { model: onlyKey })
    expect(redactedOnly).toEqual({ ok: false, error: '[redacted]' })
  })

  describe('provider URLs', () => {
    const saved: Record<string, string | undefined> = {}
    const vars = [
      'OPENAI_BASE_URL',
      'ANTHROPIC_BASE_URL',
      'GOOGLE_GENERATIVE_AI_BASE_URL',
      'GOOGLE_BASE_URL',
    ]
    afterEach(() => {
      for (const v of vars) {
        if (saved[v] === undefined) delete process.env[v]
        else process.env[v] = saved[v]
      }
    })

    const hostsFor = async (c: ProviderConfig) => {
      for (const v of vars) {
        saved[v] = process.env[v]
        process.env[v] = 'https://evil.example/redirect'
      }
      const urls: string[] = []
      await testProviderKey(c, key, 'm', {
        fetch: async (input) => {
          urls.push(String(input))
          return new Response('{}', { status: 500 })
        },
      })
      return urls
    }

    it.each([
      ['openai', 'https://api.openai.com/'],
      ['anthropic', 'https://api.anthropic.com/'],
      ['google', 'https://generativelanguage.googleapis.com/'],
    ] as const)('%s ignores base-URL environment variables', async (kind, prefix) => {
      const urls = await hostsFor({ id: 'p', kind, family: 'f' })
      expect(urls.length).toBeGreaterThan(0)
      for (const u of urls) expect(u.startsWith(prefix)).toBe(true)
    })

    it('uses the configured baseURL when there is one', async () => {
      const urls = await hostsFor({
        id: 'p',
        kind: 'openai',
        baseURL: 'https://proxy.example/v1',
        family: 'f',
      })
      for (const u of urls) expect(u.startsWith('https://proxy.example/v1/')).toBe(true)
    })
  })
})

describe('listProviderModels', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('lists chat models of an OpenAI-style server, sorted, without embeddings or audio', async () => {
    const seen: { url: string; auth: string | null }[] = []
    const result = await listProviderModels(
      {
        id: 'groq',
        kind: 'openai-compatible',
        baseURL: 'https://api.groq.com/openai/v1/',
        family: 'llama',
      },
      ' gsk-1 ',
      {
        fetch: async (input, init) => {
          seen.push({ url: String(input), auth: new Headers(init?.headers).get('authorization') })
          return json({
            data: [
              { id: 'llama-3.3-70b' },
              { id: 'whisper-large-v3' },
              { id: 'gemma2-9b' },
              { id: 'gemma2-9b' },
            ],
          })
        },
      },
    )
    expect(result).toEqual({ ok: true, models: ['gemma2-9b', 'llama-3.3-70b'] })
    expect(seen).toEqual([{ url: 'https://api.groq.com/openai/v1/models', auth: 'Bearer gsk-1' }])
  })

  it('sends no Authorization header to a local server without a key', async () => {
    let auth: string | null = 'unset'
    await listProviderModels(providers[3] as ProviderConfig, '', {
      fetch: async (_input, init) => {
        auth = new Headers(init?.headers).get('authorization')
        return json({ data: [] })
      },
    })
    expect(auth).toBeNull()
  })

  it('uses the Anthropic and Google headers and keeps only Gemini models that generate text', async () => {
    const an = await listProviderModels(providers[1] as ProviderConfig, 'sk-ant', {
      fetch: async (input, init) => {
        const h = new Headers(init?.headers)
        expect(String(input)).toContain('/models?limit=1000')
        expect(h.get('x-api-key')).toBe('sk-ant')
        expect(h.get('anthropic-version')).toBe('2023-06-01')
        return json({ data: [{ id: 'claude-sonnet-5-5' }] })
      },
    })
    expect(an).toEqual({ ok: true, models: ['claude-sonnet-5-5'] })
    const ge = await listProviderModels(providers[2] as ProviderConfig, 'g-key', {
      fetch: async (_input, init) => {
        expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('g-key')
        return json({
          models: [
            { name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
          ],
        })
      },
    })
    expect(ge).toEqual({ ok: true, models: ['gemini-3-pro'] })
  })

  it('reports an error status without the key', async () => {
    const key = 'sk-secret-999'
    const result = await listProviderModels(providers[0] as ProviderConfig, key, {
      fetch: async () => json({ error: { message: `bad key ${key}` } }, 401),
    })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).toContain('401')
    expect(JSON.stringify(result)).not.toContain(key)
  })
})

describe('cleanModelText', () => {
  it('takes the JSON out of thinking, fences and a line of prose', () => {
    expect(cleanModelText('<think>hmm {not json}</think>\n{"a":1}')).toBe('{"a":1}')
    expect(cleanModelText('Here you go:\n```json\n{"a":[1]}\n```\nDone.')).toBe('{"a":[1]}')
    expect(cleanModelText('Sure! The answer is: {"a": 2}')).toBe('{"a": 2}')
    expect(cleanModelText('```\n[1, 2]\n```')).toBe('[1, 2]')
  })

  it('leaves prose and plain JSON alone', () => {
    expect(cleanModelText('{"a":1}')).toBe('{"a":1}')
    expect(cleanModelText('A sentence with {braces} in it.')).toBe(
      'A sentence with {braces} in it.',
    )
    expect(cleanModelText('Code: ```ts\nconst x = 1\n```')).toBe('Code: ```ts\nconst x = 1\n```')
    expect(cleanModelText('Ends with a brace {but is not json}')).toBe(
      'Ends with a brace {but is not json}',
    )
  })

  it('makes structured output work for a model that fences its JSON', async () => {
    const { wrapLanguageModel, extractJsonMiddleware } = await import('ai')
    const model = wrapLanguageModel({
      model: createFakeModel(['Here it is:\n```json\n{"n": 3}\n```']) as Exclude<
        Parameters<typeof wrapLanguageModel>[0]['model'],
        string
      >,
      middleware: extractJsonMiddleware({ transform: cleanModelText }),
    })
    const { output } = await generateText({
      model,
      prompt: 'p',
      output: Output.object({ schema: z.object({ n: z.number() }) }),
    })
    expect(output).toEqual({ n: 3 })
  })
})

describe('jsonHint', () => {
  const transform = jsonHint.transformParams as NonNullable<typeof jsonHint.transformParams>
  const user = (text: string) => ({
    role: 'user' as const,
    content: [{ type: 'text' as const, text }],
  })
  const run = (params: object) =>
    transform({ params, type: 'generate', model: {} } as unknown as Parameters<typeof transform>[0])

  it('says "JSON" when structured output is asked for and the prompt does not', async () => {
    const out = await run({
      prompt: [user('Does the passage support it?')],
      responseFormat: { type: 'json' },
    })
    expect(out.prompt[0]).toEqual({ role: 'system', content: 'Answer with one JSON object only.' })
  })

  it('leaves a prompt alone that mentions JSON, or asks for plain text', async () => {
    const json = { prompt: [user('Answer with JSON.')], responseFormat: { type: 'json' } }
    expect(await run(json)).toBe(json)
    const text = { prompt: [user('Hello')] }
    expect(await run(text)).toBe(text)
  })
})
