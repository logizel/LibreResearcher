// Small text helpers that more than one area needs.

/** Lowercase words only, with words cut at a line end joined again. For comparing texts. */
export const plainText = (text: string) =>
  text
    .normalize('NFKC')
    // A word cut at the end of a line: "regular-\nization".
    .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/**
 * Whether a quote really is in a text, apart from line breaks, case and punctuation. A quote may
 * leave out a part with "…"; every part must then be there. Fewer words than `minWords` prove nothing.
 */
export function quoteIsIn(quote: string, text: string, minWords = 4): boolean {
  const parts = quote
    .split(/…|\.{3}|\[[^\]]*\]/)
    .map(plainText)
    .filter(Boolean)
  if (parts.join(' ').split(' ').length < minWords) return false
  // Without spaces: PDFs cut words ("regular- ization") and models join them again.
  const squash = (t: string) => plainText(t).replaceAll(' ', '')
  const source = squash(text)
  return parts.every((part) => source.includes(squash(part)))
}

/** How alike two vectors are: 1 for the same direction, 0 for nothing in common. */
export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}
