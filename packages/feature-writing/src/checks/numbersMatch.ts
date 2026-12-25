import type { CheckResult, Claim, Passage, Run } from '@libre/contracts'
import { describeSummary, limitNote, summarize } from '@libre/core'

export const VERIFY_VALUE_PLACEHOLDER = '[VALUE: verify]'

const PLACEHOLDER_RE = /\[VALUE:\s*verify\]/g
// A number, also with a times sign as in "2.9x" or "3×". `(?!\.\d)` keeps "2.9x" from matching
// as "2" alone.
const NUMBER_TOKEN_RE =
  /(?<![\p{L}\p{N}_.])(?:(?<![\p{L}\p{N}_])[+-])?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?!\.\d)(?:[eE][+-]?\d+)?(?:%|[x×](?![\p{L}\p{N}_]))?(?![\p{L}\p{N}_])/gu

export interface NumbersMatchResult {
  result: CheckResult
  untraced: string[]
  sanitizedText: string
}

interface ExtractedNumber {
  raw: string
  normalized: string
  start: number
  end: number
}

function normalizeNumberValue(n: number): string {
  const canonical = n === 0 ? 0 : n
  return `num:${canonical}`
}

function normalizeNumericToken(token: string): string {
  const withoutPercent = token.replace(/[%x×]$/, '')
  const withoutCommas = withoutPercent.replaceAll(',', '')
  const parsed = Number(withoutCommas)
  if (Number.isFinite(parsed)) return normalizeNumberValue(parsed)
  return `raw:${withoutCommas.toUpperCase()}`
}

/** "et al. 2026": the year of a citation. */
const ET_AL_YEAR_RE = /\bet al\.?,?\s+(?:19|20)\d{2}[a-z]?\b/g
/** A year in brackets after a name, such as "López (2026)" or "Power et al. [2022]". */
const NAMED_YEAR_RE = /\p{Lu}[\p{L}'’-]+(?:\s+et al\.?)?\s*[([](?:19|20)\d{2}[a-z]?[)\]]/gu
/** A citation in brackets, such as "(Wang et al. 2026; NYAGAR 2025)". */
const PAREN_RE = /\(([^()]*)\)/g
const CITE_PART_RE = /^\s*\p{Lu}[^;]*?,?\s(?:19|20)\d{2}[a-z]?\s*$/u

/** "95% interval" names the kind of interval. It must not let a claim say "95% accuracy". */
const INTERVAL_RE = /\b95\s?%\s+(?:confidence\s+)?(?:intervals?|CIs?)\b/gi

/**
 * Parts of a text whose numbers are not results: placeholders, the years of citations, and the
 * level of an interval.
 */
function maskedRanges(text: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = []
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }
  for (const match of text.matchAll(ET_AL_YEAR_RE)) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }
  for (const match of text.matchAll(NAMED_YEAR_RE)) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }
  for (const match of text.matchAll(INTERVAL_RE)) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }
  for (const match of text.matchAll(PAREN_RE)) {
    const parts = (match[1] ?? '').split(';')
    if (parts.every((part) => CITE_PART_RE.test(part))) {
      ranges.push({ start: match.index, end: match.index + match[0].length })
    }
  }
  return ranges
}

function extractNumbers(text: string): ExtractedNumber[] {
  const ignored = maskedRanges(text)
  const items: ExtractedNumber[] = []
  for (const match of text.matchAll(NUMBER_TOKEN_RE)) {
    const start = match.index
    const end = start + match[0].length
    if (ignored.some((r) => start >= r.start && end <= r.end)) continue
    items.push({
      raw: match[0],
      normalized: normalizeNumericToken(match[0]),
      start,
      end,
    })
  }
  return items
}

/**
 * Whether a number written in a claim is a run's metric, rounded correctly, such as 0.479 or
 * 47.9% for 0.4790459. It must keep at least two significant digits: 0.5 for 0.479 is too loose.
 * A spread is often written with one, such as ± 0.008, so `minDigits` can be 1.
 */
function roundsTo(raw: string, value: number, minDigits = 2): boolean {
  const percent = raw.endsWith('%')
  const digits = raw.replace(/[%,+-]/g, '')
  const decimals = digits.split('.')[1]?.length ?? 0
  const written = Number(digits)
  if (!Number.isFinite(written) || /e/i.test(digits)) return false
  if (digits.replace('.', '').replace(/^0+/, '').length < minDigits) return false
  const candidates = percent ? [value * 100] : [value, value * 100]
  return candidates.some((v) => Number(Math.abs(v).toFixed(decimals)) === written)
}

function collectTraceableNumbers(passages: Passage[], runs: Run[]): Set<string> {
  const traceable = new Set<string>()
  for (const passage of passages) {
    if (passage.hiddenTextFlag) continue
    for (const num of extractNumbers(passage.text)) {
      traceable.add(num.normalized)
    }
  }
  for (const run of runs) {
    for (const [key, value] of Object.entries(run.metrics)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        traceable.add(normalizeNumberValue(value))
      }
      // The numbers in a metric's name: "recall_at_10" lets a claim say "recall@10".
      for (const n of key.match(/\d+/g) ?? []) traceable.add(normalizeNumberValue(Number(n)))
    }
    // The numbers of the method, from the scripts that ran. A share such as 0.25 may be written 25%.
    for (const num of extractNumbers(`${run.setup?.summary ?? ''}\n${run.setup?.scripts ?? ''}`)) {
      traceable.add(num.normalized)
      const value = Number(num.raw)
      if (value > 0 && value < 1) {
        traceable.add(normalizeNumberValue(Number((value * 100).toPrecision(12))))
      }
    }
    // What the drafter was shown about the run, in the same words and with the same rounding.
    for (const num of extractNumbers(shownText(run))) {
      traceable.add(num.normalized)
      traceable.add(normalizeNumericToken(num.raw.replace(/^[+-]/, '')))
    }
  }
  return traceable
}

/** The mean, spread and interval of every metric, the tested difference and the condition. */
function shownText(run: Run): string {
  return [
    ...Object.entries(run.metrics).map(([k, v]) =>
      describeSummary(summarize(run.samples?.[k] ?? [v])),
    ),
    limitNote(run.samples) ?? '',
    run.verdict ?? '',
    run.condition ?? '',
  ].join('\n')
}

/** Exact values a claim may round in its own way: means and intervals, and apart, the spreads. */
function runValues(runs: Run[]): { values: number[]; spreads: number[] } {
  const values: number[] = []
  const spreads: number[] = []
  for (const run of runs) {
    for (const [key, value] of Object.entries(run.metrics)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      values.push(value)
      const summary = summarize(run.samples?.[key] ?? [])
      if (!summary || summary.n < 2) continue
      spreads.push(summary.sd)
      if (summary.ciLow !== null) values.push(summary.ciLow)
      if (summary.ciHigh !== null) values.push(summary.ciHigh)
    }
  }
  return { values, spreads }
}

/**
 * Checks that every numeric token in `claim.text` traces to an accessible cited passage (prose or
 * table) or to a finite metric in a cited experiment run. Untraced numbers are replaced with
 * `[VALUE: verify]` in `sanitizedText`.
 */
export function checkNumbersMatch(
  claim: Claim,
  passages: Passage[],
  runs: Run[],
): NumbersMatchResult {
  const claimNumbers = extractNumbers(claim.text)
  if (claimNumbers.length === 0) {
    return {
      result: {
        claimId: claim.id,
        check: 'numbers',
        ok: true,
        detail: 'No numbers in claim.',
      },
      untraced: [],
      sanitizedText: claim.text,
    }
  }

  const traceable = collectTraceableNumbers(passages, runs)
  const { values, spreads } = runValues(runs)
  const untraced: string[] = []
  let sanitized = ''
  let cursor = 0

  for (const token of claimNumbers) {
    sanitized += claim.text.slice(cursor, token.start)
    // One loose digit is fine only for a spread written as one: "± 0.008".
    const isSpread = /±\s*$/.test(claim.text.slice(0, token.start))
    if (
      traceable.has(token.normalized) ||
      values.some((v) => roundsTo(token.raw, v)) ||
      (isSpread && spreads.some((v) => roundsTo(token.raw, v, 1)))
    ) {
      sanitized += token.raw
    } else {
      untraced.push(token.raw)
      sanitized += VERIFY_VALUE_PLACEHOLDER
    }
    cursor = token.end
  }
  sanitized += claim.text.slice(cursor)

  if (untraced.length > 0) {
    return {
      result: {
        claimId: claim.id,
        check: 'numbers',
        ok: false,
        detail: `Untraced number(s): ${untraced.join(', ')}.`,
      },
      untraced,
      sanitizedText: sanitized,
    }
  }

  return {
    result: {
      claimId: claim.id,
      check: 'numbers',
      ok: true,
      detail: `All ${claimNumbers.length} number(s) traced to cited passages or runs.`,
    },
    untraced: [],
    sanitizedText: claim.text,
  }
}
