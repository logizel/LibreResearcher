import type { ExtractedText } from './types'

/** A passage shorter than this is joined with the next one, so it can be understood on its own. */
const FULL = 300
const MAX = 1200

const union = (a: ExtractedText['bbox'], b: ExtractedText['bbox']): ExtractedText['bbox'] => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
]

const glue = (a: string, b: string) =>
  /\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) ? `${a.slice(0, -1)}${b}` : `${a} ${b}`

/**
 * Joins the crumbs a PDF breaks into: half lines, formulas and list items of a few letters. In the
 * grokking review, half of all passages had under 40 characters, so a quote or a condition was often
 * cut in two. Text is joined only with its neighbour on the same page, in the same section, and
 * never hidden with visible text.
 */
export function joinShortPassages(pieces: ExtractedText[]): ExtractedText[] {
  const out: ExtractedText[] = []
  for (const piece of pieces) {
    const last = out[out.length - 1]
    if (
      last &&
      last.kind === 'text' &&
      piece.kind === 'text' &&
      last.page === piece.page &&
      last.hidden === piece.hidden &&
      last.section === piece.section &&
      (last.text.length < FULL || piece.text.length < 40) &&
      last.text.length + piece.text.length < MAX
    ) {
      out[out.length - 1] = {
        ...last,
        text: glue(last.text, piece.text),
        bbox: union(last.bbox, piece.bbox),
      }
      continue
    }
    out.push(piece)
  }
  return out
}
