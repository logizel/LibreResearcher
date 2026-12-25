import type { ProviderConfig } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { checkerProblem, readChoice, writeChoice } from '../src/renderer/modelChoice'
import { presetOf } from '../src/shared/providerPresets'

const groq = { providerId: 'groq', modelId: 'llama-3.3-70b' }
const gpt = { providerId: 'openai', modelId: 'gpt-5' }
const claude = { providerId: 'anthropic', modelId: 'claude-sonnet-5-5' }
const providers: ProviderConfig[] = [
  {
    id: 'groq',
    kind: 'openai-compatible',
    baseURL: 'https://api.groq.com/openai/v1',
    family: 'llama',
  },
  { id: 'openai', kind: 'openai', family: 'gpt' },
  { id: 'anthropic', kind: 'anthropic', family: 'claude' },
]

describe('model choice', () => {
  it('reads the most used model as the default, and keeps the rest as overrides', () => {
    const choice = readChoice([
      { agentId: 'planner', models: [groq] },
      { agentId: 'research', models: [groq] },
      { agentId: 'drafting', models: [gpt] },
      { agentId: 'gapFinder', models: [groq, gpt] },
      { agentId: 'claimChecker', models: [gpt, claude] },
    ])
    expect(choice.fallback).toEqual(groq)
    expect(choice.own).toEqual({ drafting: [gpt], gapFinder: [groq, gpt] })
    expect(choice.checker).toEqual([gpt, claude])
  })

  it('writes the default to every agent without its own model', () => {
    const assignments = writeChoice({
      fallback: { ...groq, modelId: ` ${groq.modelId} ` },
      own: { drafting: [gpt], screening: [null] },
      checker: [gpt, null],
    })
    expect(assignments.find((a) => a.agentId === 'planner')?.models).toEqual([groq])
    expect(assignments.find((a) => a.agentId === 'screening')?.models).toEqual([groq])
    expect(assignments.find((a) => a.agentId === 'drafting')?.models).toEqual([gpt])
    // Half a pair is left out, as the claim checker needs two.
    expect(assignments.some((a) => a.agentId === 'claimChecker')).toBe(false)
    expect(assignments).toHaveLength(9)
  })

  it('round-trips', () => {
    const assignments = writeChoice({
      fallback: groq,
      own: { drafting: [gpt] },
      checker: [gpt, claude],
    })
    expect(writeChoice(readChoice(assignments))).toEqual(assignments)
  })

  it('names what is wrong with the claim checker pair', () => {
    const c = (checker: [typeof gpt | null, typeof gpt | null]) =>
      checkerProblem({ fallback: null, own: {}, checker }, providers)
    expect(c([null, null])).toBeNull()
    expect(c([gpt, null])).toMatch(/second model/)
    expect(c([gpt, { ...gpt, modelId: 'gpt-5-mini' }])).toMatch(/different families/)
    expect(c([gpt, claude])).toBeNull()
  })

  it('lets one gateway give both claim checkers, when two makers made them', () => {
    const kilo: ProviderConfig = {
      id: 'kilo',
      kind: 'openai-compatible',
      baseURL: 'https://api.kilo.ai/api/gateway',
      family: 'kilo',
    }
    const model = (modelId: string) => ({ providerId: 'kilo', modelId })
    const c = (a: string, b: string) =>
      checkerProblem({ fallback: null, own: {}, checker: [model(a), model(b)] }, [kilo])
    expect(c('nvidia/nemotron:free', 'prime-intellect/intellect-4:free')).toBeNull()
    expect(c('nvidia/nemotron:free', 'nvidia/nemotron-ultra:free')).toMatch(/different families/)
  })

  it('finds the preset a provider came from by its address', () => {
    expect(presetOf(providers[0] as ProviderConfig)?.label).toBe('Groq')
    expect(
      presetOf({ kind: 'openai-compatible', baseURL: 'https://api.groq.com/openai/v1/' })?.id,
    ).toBe('groq')
    expect(presetOf({ kind: 'openai' })?.id).toBe('openai')
    expect(presetOf({ kind: 'openai-compatible', baseURL: 'http://my.server/v1' })).toBeUndefined()
  })
})

describe('Kilo Code preset', () => {
  it('sends to the Kilo Gateway, whose models list is at /models', () => {
    const kilo = presetOf({
      kind: 'openai-compatible',
      baseURL: 'https://api.kilo.ai/api/gateway/',
    })
    expect(kilo).toMatchObject({ id: 'kilo', label: 'Kilo Code', keyPage: 'https://app.kilo.ai' })
  })
})
