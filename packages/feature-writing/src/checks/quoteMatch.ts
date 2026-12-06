import type { CheckResult, Claim, Passage } from '@libre/contracts'

const DOUBLE_QUOTED_TEXT = /"([^"]*)"|\u201C([^\u201D]*)\u201D/g

/**
 * Extracts double-quoted (`"..."`) and curly-double-quoted (`“...”`) spans from text.
 * Single quotes and apostrophes are never treated as quotations.
 */
export function extractDoubleQuotes(text: string): string[] {
  const quotes: string[] = []
  for (const match of text.matchAll(DOUBLE_QUOTED_TEXT)) {
    const quoted = match[1] ?? match[2] ?? ''
    if (quoted.length > 0) quotes.push(quoted)
  }
  return quotes
}

/**
 * Verifies that every double-quoted substring in `claim.text` appears character-for-character
 * in at least one accessible cited passage.
 */
export function checkQuoteMatch(claim: Claim, passages: Passage[]): CheckResult {
  const quotes = extractDoubleQuotes(claim.text)
  if (quotes.length === 0) {
    return {
      claimId: claim.id,
      check: 'quote',
      ok: true,
      detail: 'No quotations in claim.',
    }
  }

  const accessible = passages.filter((p) => !p.hiddenTextFlag)
  const unmatched = quotes.filter((quote) => !accessible.some((p) => p.text.includes(quote)))

  if (unmatched.length > 0) {
    const formatted = unmatched.map((q) => `"${q}"`).join(', ')
    return {
      claimId: claim.id,
      check: 'quote',
      ok: false,
      detail: `Unmatched quotation(s): ${formatted}.`,
    }
  }

  return {
    claimId: claim.id,
    check: 'quote',
    ok: true,
    detail: `All ${quotes.length} quotation(s) match cited passages exactly.`,
  }
}
