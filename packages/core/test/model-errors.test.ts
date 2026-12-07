import { generateText, Output } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { describeModelError, waitOnRateLimit } from '../src/models/errors'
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
