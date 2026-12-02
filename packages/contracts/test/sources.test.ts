import { describe, expect, it } from 'vitest'
import {
  AGENT_LABELS,
  AgentIdSchema,
  APP_SETTING_LABELS,
  AppSettingsSchema,
  SECRET_LABELS,
  SECRET_VAULT_PREFIX,
  SecretIdSchema,
  SettingsSchema,
} from '../src'

const provider = (id: string) => ({ id, kind: 'openai', family: 'gpt' })

describe('sources', () => {
  it('knows the source keys and the settings', () => {
    expect(SecretIdSchema.options).toEqual(
      expect.arrayContaining(['core', 'semanticScholar', 'zotero']),
    )
    expect(AppSettingsSchema.parse({ unpaywallEmail: 'a@b.example' })).toEqual({
      unpaywallEmail: 'a@b.example',
    })
  })

  it('everything the Settings screen shows has a label', () => {
    const sorted = (names: readonly string[]) => [...names].sort()
    expect(sorted(Object.keys(SECRET_LABELS))).toEqual(sorted(SecretIdSchema.options))
    expect(sorted(Object.keys(APP_SETTING_LABELS))).toEqual(
      sorted(Object.keys(AppSettingsSchema.shape)),
    )
    expect(sorted(Object.keys(AGENT_LABELS))).toEqual(sorted(AgentIdSchema.options))
  })
})

describe('settings', () => {
  it('`app` may be left out, as in an older settings file', () => {
    expect(SettingsSchema.parse({ providers: [], assignments: [] })).toEqual({
      providers: [],
      assignments: [],
    })
  })

  it('a provider may be called like a source key, but not use the prefix of source keys', () => {
    const parse = (id: string) =>
      SettingsSchema.safeParse({ providers: [provider(id)], assignments: [] }).success
    expect(parse('core')).toBe(true)
    expect(parse(`${SECRET_VAULT_PREFIX}core`)).toBe(false)
  })

  it('still applies the model rules', () => {
    expect(
      SettingsSchema.safeParse({
        providers: [],
        assignments: [{ agentId: 'planner', models: [{ providerId: 'missing', modelId: 'm' }] }],
      }).success,
    ).toBe(false)
  })
})
