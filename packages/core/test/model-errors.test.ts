import { APICallError, generateText, Output } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  describeModelError,
  isProviderShapeError,
  retryOnBadShape,
  waitOnRateLimit,
} from '../src/models/errors'
import { createFakeModel } from '../src/models/fake'

const schema = z.object({ items: z.array(z.object({ claim: z.string() })) })

async function failure(text: string): Promise<unknown> {
  try {
    await generateText({
      model: createFakeModel([text]),
      prompt: 'x',
      output: Output.object({ schema }),
    })
  } catch (e) {
    return e
  }
  throw new Error('expected a failure')
}

describe('describeModelError', () => {
  it('names the field that did not match, without quoting the answer', async () => {
    const message = describeModelError(await failure('{"items":[{"claim":42,"secret":"abc"}]}'))
    expect(message).toMatch(/did not have the expected shape: items\.0\.claim: /)
    expect(message).not.toContain('abc')
  })

  it('names the fields it got instead, but never a name that could be text of the answer', async () => {
    expect(describeModelError(await failure('{"results":[],"my secret note":"abc"}'))).toMatch(
      /It had only: results, and 1 more\./,
    )
    expect(describeModelError(await failure('{}'))).toMatch(/It was an empty object\./)
  })

  it('says when the answer is not JSON or empty', async () => {
    expect(describeModelError(await failure('I think so.'))).toMatch(/not valid JSON/)
    expect(describeModelError(await failure(' '))).toMatch(/empty answer/)
  })

  it('leaves other errors alone', () => {
    expect(describeModelError(new Error('network down'))).toBeNull()
  })
})

describe('waitOnRateLimit', () => {
  it('waits after a rate limit and tries again, as long as Retry-After asks', async () => {
    const waited: number[] = []
    let calls = 0
    const result = await waitOnRateLimit(
      async () => {
        calls++
        if (calls === 1)
          throw Object.assign(new Error('Too Many Requests'), {
            statusCode: 429,
            responseHeaders: { 'retry-after': '9' },
          })
        if (calls === 2)
          throw Object.assign(new Error('Failed after 3 attempts'), {
            lastError: { statusCode: 429 },
          })
        return 'ok'
      },
      { sleep: async (ms) => void waited.push(ms) },
    )
    expect(result).toBe('ok')
    expect(waited).toEqual([9000, 30_000])
  })

  it('throws other errors, and gives up after the last wait', async () => {
    const sleep = async () => {}
    await expect(
      waitOnRateLimit(async () => Promise.reject(new Error('bad key')), { sleep }),
    ).rejects.toThrow('bad key')
    let calls = 0
    await expect(
      waitOnRateLimit(
        async () => {
          calls++
          throw Object.assign(new Error('rate limit'), { statusCode: 429 })
        },
        { sleep, waits: 2 },
      ),
    ).rejects.toThrow('rate limit')
    expect(calls).toBe(3)
  })
})

describe('a provider that refuses bad JSON itself', () => {
  const refused = () =>
    new APICallError({
      message: "Failed to validate JSON. Please adjust your prompt. See 'failed_generation'.",
      url: 'https://api.groq.com/openai/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 400,
      responseBody: '{"error":{"code":"json_validate_failed"}}',
    })

  it('is treated like a wrong shape: explained, and tried again', async () => {
    expect(isProviderShapeError(refused())).toBe(true)
    expect(isProviderShapeError(new Error('network down'))).toBe(false)
    expect(describeModelError(refused())).toMatch(/not valid JSON, so the provider refused it/)
    let calls = 0
    const answer = await retryOnBadShape(async () => {
      calls++
      if (calls === 1) throw refused()
      return 'ok'
    })
    expect(answer).toBe('ok')
    expect(calls).toBe(2)
  })
})

describe('a request larger than the plan allows', () => {
  it('says so in plain words', () => {
    const e = new Error(
      'Failed after 3 attempts. Last error: Request too large for model `qwen` on output tokens per minute (OTPM): Limit 1000, Requested 1158.',
    )
    expect(describeModelError(e)).toMatch(/larger than this model allows on your plan/)
  })
})

describe('describeModelError on rate limits', () => {
  it('names a daily limit and when it resets, without the account', () => {
    const e = Object.assign(
      new Error(
        'Rate limit reached for model `openai/gpt-oss-20b` in organization `org_123` on tokens per day (TPD): Limit 200000, Used 195829, Requested 5786. Please try again in 11m37.68s.',
      ),
      { statusCode: 429 },
    )
    const retry = Object.assign(new Error('Failed after 3 attempts. Last error: x'), {
      lastError: e,
    })
    const text = describeModelError(retry)
    expect(text).toContain('daily limit')
    expect(text).toContain('11m37s')
    expect(text).not.toContain('org_123')
  })

  it('calls other rate limits a rate limit', () => {
    const e = Object.assign(new Error('Too many requests'), { statusCode: 429 })
    expect(describeModelError(e)).toContain('rate limit for this model was reached')
  })
})
