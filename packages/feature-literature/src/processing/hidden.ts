/** The drawing style in force when a PDF shows text. */
export interface TextStyle {
  /** PDF text rendering mode. 3 is invisible and 7 is only for clipping. */
  renderMode?: number
  /** Grey level, 0 is black and 1 is white. */
  fillGray?: number
  /** Red, green and blue, each 0 to 1. */
  fillRgb?: [number, number, number]
  fontSize: number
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
  return style.fontSize < 4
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
