import type { CheckResult, Claim, Passage, Run } from '@libre/contracts'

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
/** A citation in brackets, such as "(Wang et al. 2026; NYAGAR 2025)". */
const PAREN_RE = /\(([^()]*)\)/g
const CITE_PART_RE = /^\s*\p{Lu}[^;]*?,?\s(?:19|20)\d{2}[a-z]?\s*$/u

/** Parts of a text whose numbers are not results: placeholders, and the years of citations. */
function maskedRanges(text: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = []
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }
  for (const match of text.matchAll(ET_AL_YEAR_RE)) {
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
 */
function roundsTo(raw: string, value: number): boolean {
  const percent = raw.endsWith('%')
  const digits = raw.replace(/[%,+-]/g, '')
  const decimals = digits.split('.')[1]?.length ?? 0
  const written = Number(digits)
  if (!Number.isFinite(written) || /e/i.test(digits)) return false
  if (digits.replace('.', '').replace(/^0+/, '').length < 2) return false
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
  }
  return traceable
}

function runValues(runs: Run[]): number[] {
  return runs.flatMap((r) =>
    Object.values(r.metrics).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v),
    ),
  )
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
  const values = runValues(runs)
  const untraced: string[] = []
  let sanitized = ''
  let cursor = 0

  for (const token of claimNumbers) {
    sanitized += claim.text.slice(cursor, token.start)
    if (traceable.has(token.normalized) || values.some((v) => roundsTo(token.raw, v))) {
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
