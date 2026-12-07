/** The drawing style in force when a PDF shows text. */
export interface TextStyle {
  /** PDF text rendering mode. 3 is invisible and 7 is only for clipping. */
  renderMode?: number
  /** Grey level, 0 is black and 1 is white. */
  fillGray?: number
  /** Red, green and blue, each 0 to 1. */
  fillRgb?: [number, number, number]
  /**
   * The size given to the font, when it is the real size. Many PDFs set the font to size 1 and
   * scale it with the text matrix, so the PDF.js reader leaves this out and checks each item's
   * drawn size instead.
   */
  fontSize?: number
}

/** A style and the characters drawn with it, in drawing order. */
export interface StyledRun {
  style: TextStyle
  text: string
}

const WHITE = 0.98

/**
 * True when text is drawn so a person cannot read it: invisible rendering, white on white, or so
 * small that it is not text. This is how prompt injection hides in a PDF.
 */
export function isHiddenStyle(style: TextStyle): boolean {
  if (style.renderMode === 3 || style.renderMode === 7) return true
  if (style.fillGray !== undefined && style.fillGray >= WHITE) return true
  if (style.fillRgb?.every((channel) => channel >= WHITE)) return true
  return style.fontSize !== undefined && style.fontSize < 4
}

/** True when text is only invisible, as in the text layer that OCR puts over a scanned page. */
export function isInvisibleOnly(style: TextStyle): boolean {
  return style.renderMode === 3
}

/**
 * One flag per text item. PDF.js gives styles and items in the same order for simple PDFs; when the
 * counts differ we cannot tell which item is which, so one hidden style hides the whole page. That
 * is the safe direction: a hidden instruction never reaches an agent.
 */
export function flagsForStyles(styles: TextStyle[], itemCount: number): boolean[] | null {
  if (styles.length === itemCount) return styles.map(isHiddenStyle)
  return styles.some(isHiddenStyle) ? Array<boolean>(itemCount).fill(true) : null
}

const squeeze = (text: string) => text.replace(/\s+/g, '')

/**
 * One flag per text item, found by lining up the characters of the items with the characters of
 * the styled runs. PDF.js often joins or splits drawing commands into items, so counting them is
 * not enough (M2 finding 8: up to 46% of real passages were hidden that way). An item is hidden
 * when most of its characters were drawn hidden.
 *
 * When the characters do not line up (a font without a Unicode map, say), it falls back to
 * `flagsForStyles`, which hides too much rather than too little.
 */
export function flagsForRuns(runs: StyledRun[], items: string[]): boolean[] | null {
  if (!runs.some((run) => isHiddenStyle(run.style))) return null

  const chars: boolean[] = []
  for (const run of runs) {
    const hidden = isHiddenStyle(run.style)
    for (let i = 0; i < squeeze(run.text).length; i++) chars.push(hidden)
  }
  const runText = runs.map((run) => squeeze(run.text)).join('')
  const itemText = items.map(squeeze).join('')
  if (runText !== itemText) {
    return flagsForStyles(
      runs.map((run) => run.style),
      items.length,
    )
  }

  const flags: boolean[] = []
  let at = 0
  for (const item of items) {
    const length = squeeze(item).length
    let hidden = 0
    for (let i = at; i < at + length; i++) if (chars[i]) hidden++
    flags.push(length > 0 && hidden * 2 > length)
    at += length
  }
  return flags
}

type Box = [number, number, number, number]

/** Hidden text found on a page, to check text from another extractor (Docling) against. */
export interface HiddenText {
  page: number
  bbox: Box
  text: string
}

function overlapShare(a: Box, b: Box): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (w <= 0 || h <= 0) return 0
  const area = Math.max((a[2] - a[0]) * (a[3] - a[1]), 1e-6)
  return (w * h) / area
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * True when a passage from another extractor holds hidden text: its box covers a hidden region,
 * or it repeats a run of the hidden words. A passage with no box is hidden when its page has any
 * hidden text, the safe direction.
 */
export function coversHiddenText(
  passage: { page: number; bbox: Box; text: string },
  hidden: HiddenText[],
): boolean {
  const onPage = hidden.filter((h) => h.page === passage.page)
  if (onPage.length === 0) return false
  const noBox = passage.bbox.every((n) => n === 0)
  if (noBox) return true

  const passageWords = ` ${words(passage.text).join(' ')} `
  for (const h of onPage) {
    if (overlapShare(h.bbox, passage.bbox) >= 0.5) return true
    const hiddenWords = words(h.text)
    // Four words in a row are enough to say it is the same text, not a common phrase. Shorter
    // hidden text counts only by its box, since "the" or "1" is in every passage.
    for (let i = 0; i + 4 <= hiddenWords.length; i++) {
      if (passageWords.includes(` ${hiddenWords.slice(i, i + 4).join(' ')} `)) return true
    }
  }
  return false
}
