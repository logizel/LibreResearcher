/** One number whose point is missing: "0 0025", "99 95%". */
const SPLIT = String.raw`\d{1,3} \d+(?: ?%)?`
const LIST = new RegExp(String.raw`(?<![\d.])(${SPLIT}(?:,? ${SPLIT})+)((?: ,? ?\.){2,})( ,)?`, 'g')
const ONE = /(?<![\d.]|∥ )(\d+) (\d+)(?: ?(%))? \.( [.,](?=\s|$))?/g
const THOUSAND = /(?<![\d.,]|\d )([1-9]\d{0,2}) (\d{3}) ,(?=\s|$)/g

/**
 * Docling moves the point of a decimal in a formula behind its digits: "0.0025," becomes
 * "0 0025 . ,". A quote or a number check then fails on a number that is right. This puts the point
 * back. A point after a space is never the end of a normal sentence, so other text stays as it is.
 */
export function putBackDecimals(text: string): string {
  return text
    .replace(LIST, (all: string, numbers: string, points: string, comma?: string) => {
      const each = numbers.match(new RegExp(SPLIT, 'g')) ?? []
      // One point for each number, or it is something else.
      if (each.length !== points.split('.').length - 1) return all
      return `${each.map((n) => n.replace(' ', '.')).join(', ')}${comma ? ',' : ''}`
    })
    .replace(
      ONE,
      (_, whole: string, part: string, percent = '', after = '') =>
        `${whole}.${part}${percent}${after.trim()}`,
    )
    .replace(THOUSAND, '$1,$2')
}

/** PDF.js reads a decimal in a formula as three pieces: "0 . 99". */
export function joinSpacedDecimals(text: string): string {
  return text.replace(/(?<![\d.])(\d+) \. (\d+)/g, '$1.$2')
}
