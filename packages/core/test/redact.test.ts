import { inspect } from 'node:util'
import { APICallError, generateText, type LanguageModel, streamText } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { createKeyRedactor, redactModel } from '../src/index'

const KEY = 'sk-se"cret/+1'
const everything = (value: unknown) =>
  inspect(value, { depth: Infinity, showHidden: true, maxStringLength: Infinity })

const FORMS = [KEY, encodeURIComponent(KEY), JSON.stringify(KEY).slice(1, -1)]
function expectNoKey(value: unknown) {
  const text = everything(value)
  for (const form of FORMS) expect(text).not.toContain(form)
}

function redactor(...keys: string[]) {
  const r = createKeyRedactor()
  for (const key of keys) r.add(key)
  return r
}

function apiError() {
  return new APICallError({
    message: `Incorrect key ${KEY}`,
    url: `https://x.example/v1?key=${encodeURIComponent(KEY)}`,
    requestBodyValues: { headers: { authorization: `Bearer ${KEY}` }, list: [KEY] },
    statusCode: 401,
    responseHeaders: { 'x-echo': KEY },
    responseBody: JSON.stringify({ error: KEY }),
    cause: new Error(`inner ${KEY}`, { cause: { deep: new Map([[KEY, new Set([KEY])]]) } }),
    data: { bytes: new TextEncoder().encode(KEY), headers: new Headers({ a: KEY }) },
  })
}

describe('key redactor', () => {
  it('removes a key the provider masked itself, even one it does not know', () => {
    const r = redactor()
    expect(
      r.redact('Incorrect API key provided: gsk_AbCd********************WxYz. You can find'),
    ).toBe('Incorrect API key provided: [redacted]. You can find')
    expect(r.redact('see sk-proj-12••••••••ab and 2 * 3')).toBe('see [redacted] and 2 * 3')
    // Markdown bold or a few stars are not a key.
    expect(r.redact('**bold** and a*b')).toBe('**bold** and a*b')
  })

  it('removes every known key in raw, URL and JSON form, longest key first', () => {
    const r = redactor('abcdefgh', 'abcdefghij', KEY)
    expect(r.redact(`abcdefghij abcdefgh ${FORMS.join(' ')}`)).toBe(
      '[redacted] [redacted] [redacted] [redacted] [redacted]',
    )
  })

  it('keeps redacting a key after another one is added, and ignores empty keys', () => {
    const r = redactor('old')
    r.add('')
    r.add('new')
    expect(r.redact('old new text')).toBe('[redacted] [redacted] text')
  })

  it('cleans errors in place, so they keep their class', () => {
    const error = apiError()
    const cleaned = redactor(KEY).redactValue(error)
    expect(cleaned).toBe(error)
    expect(APICallError.isInstance(cleaned)).toBe(true)
    expect(error.statusCode).toBe(401)
    expectNoKey(error)
    expectNoKey(error.data)
    expect(Buffer.from((error.data as { bytes: Uint8Array }).bytes).toString()).toBe('[redacted]')
    expect((error.data as { headers: Headers }).headers.get('a')).toBe('[redacted]')
  })

  it('cleans frozen errors by replacing them, and survives cycles', () => {
    const frozen = Object.freeze(new TypeError(`no ${KEY}`))
    const cleaned = redactor(KEY).redactValue(frozen) as Error
    expect(cleaned).toBeInstanceOf(TypeError)
    expectNoKey(cleaned)
    const loop: { self?: unknown; text: string } = { text: KEY }
    loop.self = loop
    const copy = redactor(KEY).redactValue(loop) as typeof loop
    expect(copy.self).toBe(copy)
    expectNoKey(copy)
    expect(loop.text).toBe(KEY)
  })

  it('cleans an error whose message is inherited, such as DOMException', () => {
    const error = redactor(KEY).redactValue(new DOMException(KEY, 'AbortError')) as Error
    expect(error.message).toBe('[redacted]')
    expect(error.name).toBe('AbortError')
  })

  it('removes a long key from an error’s own name, type and code', () => {
    const error = Object.assign(new Error('x'), {
      name: 'sk-long-secret-key',
      type: 'at sk-long-secret-key',
      code: encodeURIComponent('sk-long-secret-key'),
    })
    redactor('sk-long-secret-key').redactValue(error)
    expect(error).toMatchObject({ name: '[redacted]', type: 'at [redacted]', code: '[redacted]' })
  })

  it('leaves values without a key exactly as they are', () => {
    class Custom {
      text = 'fine'
    }
    const value = { n: 1, date: new Date(0), none: null, list: ['x'], custom: new Custom() }
    expect(redactor(KEY).redactValue(value)).toBe(value)
    const url = new URL('https://x.example/')
    expect(redactor(KEY).redactValue(url)).toBe(url)
  })

  it('never changes property names; `name`, `type` and `code` lose only long keys', () => {
    const r = redactor('long-secret-key', 'test')
    const error = Object.assign(new Error('key long-secret-key, test'), {
      code: 'test',
      data: { type: 'test', code: 'long-secret-key', name: 'test', test: 'x test', detail: 'test' },
    })
    r.redactValue(error)
    expect(error).toMatchObject({
      name: 'Error',
      message: 'key [redacted], [redacted]',
      code: 'test',
      data: {
        type: 'test',
        code: '[redacted]',
        name: 'test',
        test: 'x [redacted]',
        detail: '[redacted]',
      },
    })
  })

  it('removes a long key anywhere, but a short one only when it stands alone', () => {
    expect(redactor('longkey8').redact('xxlongkey8xx')).toBe('xx[redacted]xx')
    const short = redactor('test')
    expect(short.redact('contest testing latest test_1 pre-test a.test test.example')).toBe(
      'contest testing latest test_1 pre-test a.test test.example',
    )
    for (const [before, after] of [
      ['Bearer test', 'Bearer [redacted]'],
      ['"test"', '"[redacted]"'],
      ['key=test&x', 'key=[redacted]&x'],
      ['Bad key: test.', 'Bad key: [redacted].'],
      ['test', '[redacted]'],
      ['été-test', 'été-test'],
    ]) {
      expect(short.redact(before as string)).toBe(after)
    }
  })

  it('handles keys with special characters, and never redacts its own marker', () => {
    expect(redactor('a.*(b').redact('say a.*(b now, aXXb')).toBe('say [redacted] now, aXXb')
    expect(redactor('redacted', 'secret-key').redact('secret-key')).toBe('[redacted]')
  })
})

type StreamPart =
  Awaited<ReturnType<MockLanguageModelV4['doStream']>>['stream'] extends ReadableStream<infer P>
    ? P
    : never

const parts = (model: LanguageModel, r = redactor(KEY)) => redactModel(model, r)

describe('redactModel', () => {
  it('cleans an error thrown by generate', async () => {
    const model = new MockLanguageModelV4({ doGenerate: () => Promise.reject(apiError()) })
    const error = await generateText({ model: parts(model), prompt: 'p', maxRetries: 1 }).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(Error)
    expectNoKey(error)
  })

  const reply = {
    content: [
      { type: 'text' as const, text: 'x none test ollama: text, testing, sk-long-secret-key' },
      { type: 'source' as const, sourceType: 'url' as const, id: 'x', url: 'https://ollama.test/' },
    ],
    finishReason: { unified: 'stop' as const, raw: 'test' },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
    warnings: [],
    request: { body: { none: 'test' } },
    response: { id: 'ollama', headers: { x: 'x' }, body: { type: 'none' }, timestamp: new Date(5) },
  }
  const streamParts: StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'x' },
    { type: 'text-delta', id: 'x', delta: 'x none test ollama ' },
    { type: 'text-delta', id: 'x', delta: 'text testing sk-long-secret-key' },
    { type: 'text-end', id: 'x' },
    { type: 'raw', rawValue: { error: 'test' } },
    { type: 'finish', finishReason: reply.finishReason, usage: reply.usage },
  ]
  const readAll = async (stream: ReadableStream) => {
    const read: unknown[] = []
    for await (const part of stream) read.push(part)
    return read
  }

  it.each(['x', 'none', 'test', 'ollama', 'sk-long-secret-key'])(
    'with the key "%s", successful replies pass through unchanged',
    async (key) => {
      const before = structuredClone({ reply, streamParts })
      const streamResult = { request: { body: key }, response: { headers: { x: key } } }
      const model = parts(
        new MockLanguageModelV4({
          doGenerate: async () => reply,
          doStream: async () => ({
            ...streamResult,
            stream: new ReadableStream({
              start(c) {
                for (const part of streamParts) c.enqueue(part)
                c.close()
              },
            }),
          }),
        }),
        redactor(key),
      ) as MockLanguageModelV4

      expect(await model.doGenerate({ prompt: [] })).toBe(reply)
      const { stream, ...rest } = await model.doStream({ prompt: [] })
      expect(rest).toEqual(streamResult)
      const read = await readAll(stream)
      expect(read.every((part, i) => part === streamParts[i])).toBe(true)
      expect(read).toHaveLength(streamParts.length)
      expect({ reply, streamParts }).toEqual(before)

      expect((await generateText({ model, prompt: 'p' })).text).toBe(
        'x none test ollama: text, testing, sk-long-secret-key',
      )
      expect(await streamText({ model, prompt: 'p' }).text).toBe(
        'x none test ollama text testing sk-long-secret-key',
      )
    },
  )

  it.each(['x', 'none', 'test', 'ollama'])(
    'with the key "%s", an error still reads sensibly',
    async (key) => {
      const thrown = new APICallError({
        message: `Incorrect API key provided: ${key}. Your latest text request to gpt-x matched nonexistent contests.`,
        url: 'https://api.example.com/v1/chat',
        requestBodyValues: {
          model: 'llama',
          messages: [{ role: 'user', content: 'a testing text' }],
        },
        statusCode: 401,
        responseHeaders: { 'content-type': 'application/json', 'x-request-id': 'abc' },
        responseBody: `{"error":{"message":"bad key ${key}"}}`,
        data: { error: { type: 'invalid_request_error', code: key } },
      })
      const model = new MockLanguageModelV4({ doGenerate: () => Promise.reject(thrown) })
      const error = (await generateText({
        model: parts(model, redactor(key)),
        prompt: 'p',
        maxRetries: 0,
      }).catch((e: unknown) => e)) as APICallError
      expect(APICallError.isInstance(error)).toBe(true)
      expect(error.message).toBe(
        'Incorrect API key provided: [redacted]. Your latest text request to gpt-x matched nonexistent contests.',
      )
      expect(error).toMatchObject({
        name: 'AI_APICallError',
        statusCode: 401,
        url: 'https://api.example.com/v1/chat',
        requestBodyValues: {
          model: 'llama',
          messages: [{ role: 'user', content: 'a testing text' }],
        },
        responseHeaders: { 'content-type': 'application/json', 'x-request-id': 'abc' },
        responseBody: '{"error":{"message":"bad key [redacted]"}}',
        data: { error: { type: 'invalid_request_error', code: key } },
      })
    },
  )

  const streamOf = (stream: ReadableStream) =>
    new MockLanguageModelV4({ doStream: async () => ({ stream }) })

  async function streamErrors(model: LanguageModel) {
    const seen: unknown[] = []
    const result = streamText({
      model: parts(model),
      prompt: 'p',
      maxRetries: 0,
      onError: ({ error }) => {
        seen.push(error)
      },
    })
    try {
      for await (const part of result.fullStream) seen.push(part)
    } catch (e) {
      seen.push(e)
    }
    await Promise.resolve(result.text).then(undefined, (e: unknown) => seen.push(e))
    return seen
  }

  it('cleans an error thrown when a stream is started', async () => {
    const seen = await streamErrors(
      new MockLanguageModelV4({ doStream: () => Promise.reject(apiError()) }),
    )
    expect(seen.length).toBeGreaterThan(0)
    expectNoKey(seen)
  })

  it('cleans error parts inside a stream', async () => {
    const seen = await streamErrors(
      streamOf(
        new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            c.enqueue({ type: 'error', error: apiError() })
            c.close()
          },
        }),
      ),
    )
    expect(everything(seen)).toContain('Incorrect key [redacted]')
    expectNoKey(seen)
  })

  it('cleans the error of a stream that breaks', async () => {
    const seen = await streamErrors(
      streamOf(
        new ReadableStream({
          pull(c) {
            c.error(apiError())
          },
        }),
      ),
    )
    expect(everything(seen)).toContain('[redacted]')
    expectNoKey(seen)
  })

  it('passes a cancel on to the provider stream', async () => {
    let cancelled = false
    const source = new ReadableStream({
      cancel() {
        cancelled = true
      },
    })
    const wrapped = parts(streamOf(source)) as MockLanguageModelV4
    const { stream } = await wrapped.doStream({ prompt: [] })
    await stream.cancel()
    expect(cancelled).toBe(true)
  })
})
