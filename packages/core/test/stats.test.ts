import { describe, expect, it } from 'vitest'
import { compareMeans, limitNote, separates, summarize, tCritical } from '../src/stats'

describe('summarize', () => {
  it('gives the mean, the spread and a 95% interval for the mean', () => {
    const s = summarize([0.8, 0.9, 1.0])
    expect(s?.n).toBe(3)
    expect(s?.mean).toBeCloseTo(0.9, 10)
    // Sample standard deviation, dividing by n - 1.
    expect(s?.sd).toBeCloseTo(0.1, 10)
    // mean ± t(0.975, df 2) * sd / sqrt(n) = 0.9 ± 4.303 * 0.0577
    expect(s?.ciLow).toBeCloseTo(0.6516, 3)
    expect(s?.ciHigh).toBeCloseTo(1.1484, 3)
  })

  it('cannot say anything about the spread of a single measurement', () => {
    const s = summarize([0.42])
    expect(s).toMatchObject({ n: 1, mean: 0.42, sd: 0 })
    // No interval from one number: the screens and the paper must not print a fake one.
    expect(s?.ciLow).toBeNull()
    expect(s?.ciHigh).toBeNull()
  })

  it('finds no spread in equal scores, whatever rounding does to their mean', () => {
    for (const v of [0.4, 0.51, 0.1, 1 / 3]) {
      expect(summarize([v, v, v, v, v])).toMatchObject({ mean: v, sd: 0 })
    }
  })

  it('keeps the interval of a yes-or-no metric between 0 and 1', () => {
    // 4 of 5 seeds: the usual interval would be 0.245 to 1.36. Wilson's is 0.376 to 0.964.
    const s = summarize([1, 1, 0, 1, 1])
    expect(s?.mean).toBeCloseTo(0.8, 10)
    expect(s?.ciLow).toBeCloseTo(0.376, 3)
    expect(s?.ciHigh).toBeCloseTo(0.964, 3)
  })

  it('has no summary without a measurement', () => {
    expect(summarize([])).toBeNull()
  })
})

describe('separates', () => {
  const of = (values: number[]) => summarize(values) as NonNullable<ReturnType<typeof summarize>>

  it('calls the change real when the measurements do not overlap', () => {
    const better = of([0.9, 0.91, 0.92, 0.9, 0.91])
    const base = of([0.8, 0.81, 0.82, 0.8, 0.81])
    expect(separates(better, base, 'maximize')).toMatchObject({ real: true })
  })

  it('refuses a difference that the noise between seeds can explain', () => {
    // The first pair is 186 of 188 against 183 of 188, a real project's best and baseline. The
    // other seeds are made up, to show a spread that is wider than that gap.
    const changed = of([0.9894, 0.9734, 0.984, 0.9681, 0.9787])
    const base = of([0.9734, 0.9787, 0.9681, 0.9894, 0.9734])
    const verdict = separates(changed, base, 'maximize')
    expect(verdict.real).toBe(false)
    expect(verdict.reason).toContain('seeds')
  })

  it('reads the goal, so a lower score can be the better one', () => {
    const lower = of([1.0, 1.1, 1.0, 1.1, 1.0])
    const higher = of([2.0, 2.1, 2.0, 2.1, 2.0])
    expect(separates(lower, higher, 'minimize').real).toBe(true)
    expect(separates(higher, lower, 'minimize').real).toBe(false)
  })

  it('compares two methods that have no randomness directly', () => {
    const a = of([0.5, 0.5, 0.5])
    const b = of([0.4, 0.4, 0.4])
    expect(separates(a, b, 'maximize')).toMatchObject({ real: true })
    // Equal scores on every seed say nothing about luck in which examples were tested.
    expect(separates(a, b, 'maximize').reason).toContain('how many examples')
    expect(separates(b, a, 'maximize').real).toBe(false)
    expect(separates(a, a, 'maximize').real).toBe(false)
  })

  it('never calls one measurement against one measurement real', () => {
    const verdict = separates(of([0.99]), of([0.5]), 'maximize')
    expect(verdict.real).toBe(false)
    expect(verdict.reason).toContain('once')
  })
})

describe('tCritical', () => {
  it('gives the values of the t table', () => {
    expect(tCritical(0.05, 4)).toBeCloseTo(2.776, 3)
    expect(tCritical(0.05, 30)).toBeCloseTo(2.042, 3)
    expect(tCritical(0.05 / 3, 8)).toBeCloseTo(3.016, 2)
    expect(tCritical(0.05, 1)).toBeCloseTo(12.706, 2)
  })
})

describe('compareMeans', () => {
  const of = (values: number[]) => summarize(values) as NonNullable<ReturnType<typeof summarize>>

  it('finds a difference in either direction, and says which way it goes', () => {
    const slow = of([1170, 1180, 1175, 1160, 1190])
    const fast = of([130, 135, 140, 138, 132])
    expect(compareMeans(fast, slow)).toMatchObject({ differs: true })
    expect(compareMeans(fast, slow).reason).toContain(
      'the difference of -1040 holds up over 5 seeds',
    )
    expect(compareMeans(slow, fast).reason).toContain('the difference of 1040')
  })

  it('says that nothing was shown when seeds swing more than the gap', () => {
    const result = compareMeans(of([0.52, 0.48, 0.55]), of([0.5, 0.49, 0.53]))
    expect(result.differs).toBe(false)
    expect(result.reason).toContain('no difference was shown')
  })

  it('asks for more when several pairs are compared', () => {
    const a = of([1, 1.2, 1.1, 0.9, 1.3])
    const b = of([1.4, 1.5, 1.2, 1.35, 1.3])
    expect(compareMeans(a, b).differs).toBe(true)
    const strict = compareMeans(a, b, { comparisons: 6 })
    expect(strict.differs).toBe(false)
    expect(strict.reason).toContain('adjusted for 6 comparisons')
  })
})

describe('limitNote', () => {
  // The grokking rerun: a seed that never grokked counts as the last step, so the mean of
  // grok_step mixes measured steps with stand-ins.
  it('says which metrics stopped at the limit, and on how many seeds', () => {
    const note = limitNote({
      grok_step: [5900, 9900, 7800, 7600, 10_000],
      lead_time: [5197, 9181, 7086, 6840, 0],
      max_steps: [10_000, 10_000, 10_000, 10_000, 10_000],
      test_grok_step: [5900, 10_000, 6600, 6900, 10_000],
      test_max_steps: [10_000, 10_000, 10_000, 10_000, 10_000],
    })
    expect(note).toContain('grok_step stopped at the limit (10000) on 1 of 5 seeds')
    expect(note).toContain('test_grok_step stopped at the limit (10000) on 2 of 5 seeds')
    expect(note).toContain('never got there')
    expect(note).not.toContain('lead_time stopped')
  })

  it('says nothing when every seed got there, or no limit was reported', () => {
    expect(limitNote({ grok_step: [2100, 2300], max_steps: [10_000, 10_000] })).toBeNull()
    expect(limitNote({ accuracy: [1, 1] })).toBeNull()
    expect(limitNote(undefined)).toBeNull()
  })
})
