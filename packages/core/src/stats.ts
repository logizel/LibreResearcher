import type { MetricSummary } from '@libre/contracts'

/**
 * Statistics for experiment results. The point is modest and strict: a method that scores higher
 * once has not been shown to be better. Only a difference that survives repetition counts.
 */

/** t for a two-sided 95% interval, by degrees of freedom. Above 30 the normal value is close. */
const T_95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
]

/** Rounds the degrees of freedom down, which widens the interval rather than narrowing it. */
const tFor = (df: number): number => {
  const whole = Math.max(1, Math.floor(df))
  return T_95[whole - 1] ?? 1.96
}

/**
 * Wilson's 95% interval for a share, such as 4 of 5 seeds. The usual interval can leave 0 to 1:
 * for 4 of 5 it says 0.245 to 1.36.
 */
function wilson(share: number, n: number): { ciLow: number; ciHigh: number } {
  const z2 = 1.96 ** 2
  const middle = (share + z2 / (2 * n)) / (1 + z2 / n)
  const margin = (1.96 * Math.sqrt((share * (1 - share)) / n + z2 / (4 * n ** 2))) / (1 + z2 / n)
  return { ciLow: middle - margin, ciHigh: middle + margin }
}

/**
 * Mean, spread and a 95% interval for the mean of one metric measured several times. A single
 * measurement has no interval: `ciLow` and `ciHigh` are null, so nothing can print a made-up one.
 */
export function summarize(values: readonly number[]): MetricSummary | null {
  const n = values.length
  if (n === 0) return null
  const mean = values.reduce((sum, v) => sum + v, 0) / n
  if (n === 1) return { n, mean, sd: 0, ciLow: null, ciHigh: null }
  // Adding equal numbers can round, which would look like a tiny spread.
  const first = values[0] as number
  if (values.every((v) => v === first)) {
    return { n, mean: first, sd: 0, ciLow: first, ciHigh: first }
  }
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1)
  const sd = Math.sqrt(variance)
  if (values.every((v) => v === 0 || v === 1)) return { n, mean, sd, ...wilson(mean, n) }
  const margin = tFor(n - 1) * (sd / Math.sqrt(n))
  return { n, mean, sd, ciLow: mean - margin, ciHigh: mean + margin }
}

export interface Verdict {
  /** Did the change really do better, beyond the noise between seeds? */
  real: boolean
  /** Plain English for the log, the approval and the paper. */
  reason: string
  /** The 95% interval for the difference of the means, when one can be computed. */
  difference: { low: number; high: number } | null
}

const round = (value: number) => Number(value.toPrecision(3))

/**
 * Welch's test: is one method's mean really better than another's, or is the gap within the spread
 * between seeds? Both must have been measured at least twice, because a single pair of numbers
 * cannot tell a real difference from luck.
 */
export function separates(
  candidate: MetricSummary,
  incumbent: MetricSummary,
  goal: 'maximize' | 'minimize',
): Verdict {
  const diff = candidate.mean - incumbent.mean
  const better = goal === 'maximize' ? diff > 0 : diff < 0

  if (candidate.n < 2 || incumbent.n < 2) {
    return {
      real: false,
      reason:
        'Each method was measured only once, so this difference could be luck. Raise the repeats of the setup to measure the spread.',
      difference: null,
    }
  }

  const varA = candidate.sd ** 2 / candidate.n
  const varB = incumbent.sd ** 2 / incumbent.n
  const se = Math.sqrt(varA + varB)

  // Neither method varies between seeds, so the difference is exactly what it looks like.
  if (se === 0) {
    return {
      real: better,
      reason: better
        ? `Both methods give the same score every time, and this one is better by ${round(Math.abs(diff))}. Seeds cannot show luck in the data itself: check how many examples were scored.`
        : 'Both methods give the same score every time, and this one is not better.',
      difference: { low: diff, high: diff },
    }
  }

  const df = (varA + varB) ** 2 / (varA ** 2 / (candidate.n - 1) + varB ** 2 / (incumbent.n - 1))
  const margin = tFor(df) * se
  const low = diff - margin
  const high = diff + margin
  const difference = { low, high }
  // The interval for the difference must stay on one side of zero, the side the goal wants.
  const real = goal === 'maximize' ? low > 0 : high < 0
  if (real) {
    return {
      real,
      reason: `The difference of ${round(diff)} holds up over ${candidate.n} seeds (95% interval ${round(low)} to ${round(high)}).`,
      difference,
    }
  }
  return {
    real,
    reason: better
      ? `The difference of ${round(diff)} is within the spread between seeds (95% interval ${round(low)} to ${round(high)}, which includes no change).`
      : `This method is not better: the difference is ${round(diff)} (95% interval ${round(low)} to ${round(high)} over ${candidate.n} seeds).`,
    difference,
  }
}

/** One line for a screen, a prompt or the paper, such as `0.978 ± 0.008 (5 seeds)`. */
export function describeSummary(summary: MetricSummary | null): string {
  if (!summary) return 'not measured'
  if (summary.n === 1) return `${round(summary.mean)} (measured once)`
  return `${round(summary.mean)} ± ${round(summary.sd)} (${summary.n} seeds, 95% interval ${round(summary.ciLow ?? summary.mean)} to ${round(summary.ciHigh ?? summary.mean)})`
}

/**
 * A run that never got there counts as the last step, so that it cannot look fast. A mean over such
 * seeds is not a measured time. This names them, or gives null. A limit is a metric that starts
 * with "max_", such as `max_steps`, with the same value on every seed.
 */
export function limitNote(samples: Record<string, readonly number[]> | undefined): string | null {
  const all = Object.entries(samples ?? {})
  const notes: string[] = []
  for (const [name, limits] of all) {
    const prefix = /^(test_)?max_/.exec(name)
    const limit = limits[0]
    if (!prefix || limit === undefined || limits.some((v) => v !== limit)) continue
    for (const [metric, values] of all) {
      if (/^(test_)?max_/.test(metric) || metric.startsWith('test_') !== Boolean(prefix[1]))
        continue
      const stopped = values.filter((v) => v === limit).length
      if (stopped > 0) {
        notes.push(
          `${metric} stopped at the limit (${limit}) on ${stopped} of ${values.length} seeds`,
        )
      }
    }
  }
  if (notes.length === 0) return null
  return `${notes.join('; ')}. Those seeds never got there: the value is a stand-in, and so is everything computed from it. Say on how many seeds it happened, and do not report the mean as a measured time.`
}

/** ln Γ(x), by Lanczos' approximation. */
function lnGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155,
    0.001208650973866179, -0.000005395239384953,
  ]
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5)
  const sum = c.reduce((acc, v, i) => acc + v / (x + 1 + i), 1.000000000190015)
  return -t + Math.log((2.5066282746310007 * sum) / x)
}

/** The regularized incomplete beta function, by its continued fraction. */
function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a)
  const front = Math.exp(
    lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  )
  const tiny = 1e-300
  const guard = (v: number) => (Math.abs(v) < tiny ? tiny : v)
  let c = 1
  let d = 1 / guard(1 - ((a + b) * x) / (a + 1))
  let h = d
  for (let m = 1; m <= 300; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m))
    d = 1 / guard(1 + even * d)
    c = guard(1 + even / c)
    h *= d * c
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))
    d = 1 / guard(1 + odd * d)
    c = guard(1 + odd / c)
    const step = d * c
    h *= step
    if (Math.abs(step - 1) < 1e-12) break
  }
  return (front * h) / a
}

/** How far a t value must be from zero to have at most `alpha` outside it, on both sides. */
export function tCritical(alpha: number, df: number): number {
  const outside = (t: number) => incompleteBeta(df / (df + t * t), df / 2, 0.5)
  let low = 0
  let high = 1
  while (outside(high) > alpha && high < 1e6) high *= 2
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2
    if (outside(mid) > alpha) low = mid
    else high = mid
  }
  return high
}

/**
 * Do two conditions of a comparison differ? Welch's test, with no side that is hoped for. With
 * several pairs, one of them differs by luck more often, so the interval is widened for their
 * number (Bonferroni).
 */
export function compareMeans(
  a: MetricSummary,
  b: MetricSummary,
  opts: { comparisons?: number } = {},
): { differs: boolean; reason: string; difference: { low: number; high: number } | null } {
  const diff = a.mean - b.mean
  if (a.n < 2 || b.n < 2) {
    return {
      differs: false,
      reason: `the difference is ${round(diff)}, but each was measured only once, so it could be luck.`,
      difference: null,
    }
  }
  const varA = a.sd ** 2 / a.n
  const varB = b.sd ** 2 / b.n
  const se = Math.sqrt(varA + varB)
  if (se === 0) {
    return {
      differs: diff !== 0,
      reason:
        diff === 0
          ? 'both give the same score on every seed.'
          : `the difference is ${round(diff)}, and neither varies between seeds.`,
      difference: { low: diff, high: diff },
    }
  }
  const comparisons = Math.max(1, opts.comparisons ?? 1)
  const df = (varA + varB) ** 2 / (varA ** 2 / (a.n - 1) + varB ** 2 / (b.n - 1))
  const margin = tCritical(0.05 / comparisons, df) * se
  const low = diff - margin
  const high = diff + margin
  const differs = low > 0 || high < 0
  const adjusted = comparisons > 1 ? `, adjusted for ${comparisons} comparisons` : ''
  const interval = `95% interval ${round(low)} to ${round(high)}${adjusted}`
  return {
    differs,
    reason: differs
      ? `the difference of ${round(diff)} holds up over ${Math.min(a.n, b.n)} seeds (${interval}).`
      : `no difference was shown: ${round(diff)} is within the spread between seeds (${interval}, which includes none).`,
    difference: { low, high },
  }
}
