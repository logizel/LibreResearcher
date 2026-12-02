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
    responseHeaders: { 'x-echo': KEY, [KEY]: 'as a name' },
    responseBody: JSON.stringify({ error: KEY }),
    cause: new Error(`inner ${KEY}`, { cause: { deep: new Map([[KEY, new Set([KEY])]]) } }),
    data: { bytes: new TextEncoder().encode(KEY), headers: new Headers({ a: KEY }) },
  })
}

describe('key redactor', () => {
  it('removes every known key in raw, URL and JSON form, longest key first', () => {
    const r = redactor('abc', 'abcdef', KEY)
    expect(r.redact(`abcdef abc ${FORMS.join(' ')}`)).toBe(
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

  it('leaves ordinary values as they are', () => {
    const date = new Date(0)
    const value = { n: 1, date, none: null, list: ['x'] }
    expect(redactor(KEY).redactValue(value)).toEqual(value)
  })
})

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

  it('cleans what a server echoes in a successful reply', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: 'text', text: `you sent ${KEY}` }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
        response: { headers: { echo: KEY }, body: { echo: KEY }, timestamp: new Date(5) },
      }),
    })
    const result = await generateText({ model: parts(model), prompt: 'p' })
    expect(result.text).toBe('you sent [redacted]')
    expect(result.response.timestamp).toEqual(new Date(5))
    expectNoKey(result)
  })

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
