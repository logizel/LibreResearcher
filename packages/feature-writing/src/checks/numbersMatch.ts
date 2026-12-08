import type { CheckResult, Claim, Passage, Run } from '@libre/contracts'

export const VERIFY_VALUE_PLACEHOLDER = '[VALUE: verify]'

const PLACEHOLDER_RE = /\[VALUE:\s*verify\]/g
const NUMBER_TOKEN_RE =
  /(?<![\p{L}\p{N}_.])(?:(?<![\p{L}\p{N}_])[+-])?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?%?(?![\p{L}\p{N}_])/gu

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
  const withoutPercent = token.endsWith('%') ? token.slice(0, -1) : token
  const withoutCommas = withoutPercent.replaceAll(',', '')
  const parsed = Number(withoutCommas)
  if (Number.isFinite(parsed)) return normalizeNumberValue(parsed)
  return `raw:${withoutCommas.toUpperCase()}`
}

function maskedRanges(text: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = []
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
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

/** How many numbers the text states, not counting `[VALUE: verify]` placeholders. */
export function countNumbers(text: string): number {
  return extractNumbers(text).length
}

/** True when the text still holds a `[VALUE: verify]` placeholder. */
export function hasPlaceholder(text: string): boolean {
  return /\[VALUE:\s*verify\]/.test(text)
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
    for (const value of Object.values(run.metrics)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        traceable.add(normalizeNumberValue(value))
      }
    }
  }
  return traceable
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
  const untraced: string[] = []
  let sanitized = ''
  let cursor = 0

  for (const token of claimNumbers) {
    sanitized += claim.text.slice(cursor, token.start)
    if (traceable.has(token.normalized)) {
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
