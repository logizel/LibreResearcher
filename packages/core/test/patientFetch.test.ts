import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { generateText } from 'ai'
import { afterEach, describe, expect, it } from 'vitest'
import { PATIENT } from '../src/models/patientFetch'
import { createModelRegistry } from '../src/models/registry'

let server: http.Server | undefined
afterEach(() => server?.close())

/** A model server that says nothing for a while, then sends the whole answer. */
async function slowServer(ms: number): Promise<string> {
  server = http.createServer((req, res) => {
    req.resume()
    setTimeout(() => {
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          id: '1',
          created: 1,
          model: 'slow',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'late' }, finish_reason: 'stop' },
          ],
        }),
      )
    }, ms)
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
}

const modelAt = (baseURL: string) => {
  const [entry] = createModelRegistry({
    settings: {
      providers: [{ id: 'p', kind: 'openai-compatible', family: 'p', baseURL }],
      assignments: [{ agentId: 'planner', models: [{ providerId: 'p', modelId: 'slow' }] }],
    } as Parameters<typeof createModelRegistry>[0]['settings'],
    getKey: () => 'k',
  }).forAgent('planner')
  if (!entry) throw new Error('no model')
  return entry.model
}

describe('calls to a slow model', () => {
  it('have no time limit of their own', () => {
    expect(PATIENT).toEqual({ headersTimeout: 0, bodyTimeout: 0 })
  })

  it('get the answer, and end when the job is cancelled', async () => {
    const model = modelAt(await slowServer(150))
    expect((await generateText({ model, prompt: 'x' })).text).toBe('late')
    await expect(
      generateText({ model, prompt: 'x', maxRetries: 0, abortSignal: AbortSignal.timeout(30) }),
    ).rejects.toThrow()
  })

  // Longer than Node's own limit of 5 minutes: LR_SLOW_REAL=1 pnpm test packages/core/test/patientFetch.test.ts
  it.runIf(process.env.LR_SLOW_REAL === '1')(
    'wait longer than five minutes',
    async () => {
      const model = modelAt(await slowServer(330_000))
      const { text } = await generateText({ model, prompt: 'x', maxRetries: 0 })
      expect(text).toBe('late')
    },
    400_000,
  )
})
