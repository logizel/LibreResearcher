import { describe, expect, it } from 'vitest'
import {
  APP_SETTING_HELP,
  AppSettingsSchema,
  DEFAULT_JOB_CONCURRENCY,
  MAX_JOB_CONCURRENCY,
  newId,
  ProgressDataSchema,
  SECRET_HELP,
  SecretIdSchema,
  SettingsSchema,
  SOURCE_LABELS,
  SourceIdSchema,
} from '../src'

const sorted = (names: readonly string[]) => [...names].sort()

describe('job concurrency setting', () => {
  const settings = (jobConcurrency: unknown) =>
    SettingsSchema.safeParse({ providers: [], assignments: [], jobConcurrency })

  it('may be left out, as in an older settings file', () => {
    expect(SettingsSchema.parse({ providers: [], assignments: [] })).not.toHaveProperty(
      'jobConcurrency',
    )
  })

  it('takes a whole number from 1 to the maximum', () => {
    expect(settings(1).success).toBe(true)
    expect(settings(MAX_JOB_CONCURRENCY).success).toBe(true)
    expect(settings(0).success).toBe(false)
    expect(settings(MAX_JOB_CONCURRENCY + 1).success).toBe(false)
    expect(settings(2.5).success).toBe(false)
    expect(settings('3').success).toBe(false)
  })

  it('has a default inside the allowed range', () => {
    expect(DEFAULT_JOB_CONCURRENCY).toBeGreaterThanOrEqual(1)
    expect(DEFAULT_JOB_CONCURRENCY).toBeLessThanOrEqual(MAX_JOB_CONCURRENCY)
  })
})

describe('progress data', () => {
  it('accepts source, paper, experiment and counts, all optional', () => {
    const paperId = newId('pap')
    expect(ProgressDataSchema.parse({})).toEqual({})
    expect(
      ProgressDataSchema.parse({
        source: 'arxiv',
        paper: { id: paperId, title: 'A paper' },
        experiment: 'run 2',
        done: 3,
        total: 8,
      }),
    ).toEqual({
      source: 'arxiv',
      paper: { id: paperId, title: 'A paper' },
      experiment: 'run 2',
      done: 3,
      total: 8,
    })
  })

  it('ignores other fields, such as those of the Python setup', () => {
    expect(ProgressDataSchema.parse({ stage: 'download-uv', received: 5, total: 10 })).toEqual({
      total: 10,
    })
  })

  it('refuses wrong values', () => {
    expect(ProgressDataSchema.safeParse({ source: 'google' }).success).toBe(false)
    expect(ProgressDataSchema.safeParse({ done: -1 }).success).toBe(false)
    expect(ProgressDataSchema.safeParse({ paper: { id: 'nope', title: 'x' } }).success).toBe(false)
  })
})

describe('labels and help', () => {
  it('every source has a label', () => {
    expect(sorted(Object.keys(SOURCE_LABELS))).toEqual(sorted(SourceIdSchema.options))
  })

  it('every source key and setting says where to get it, with an https link', () => {
    expect(sorted(Object.keys(SECRET_HELP))).toEqual(sorted(SecretIdSchema.options))
    expect(sorted(Object.keys(APP_SETTING_HELP))).toEqual(
      sorted(Object.keys(AppSettingsSchema.shape)),
    )
    for (const help of [...Object.values(SECRET_HELP), ...Object.values(APP_SETTING_HELP)]) {
      expect(help.text.trim()).not.toBe('')
      if (help.url !== undefined) expect(new URL(help.url).protocol).toBe('https:')
    }
  })
})
