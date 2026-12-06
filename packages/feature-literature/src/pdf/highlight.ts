export interface HighlightStyle {
  left: string
  top: string
  width: string
  height: string
}

/** One decimal at most, clamped to the page. */
function percent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(100, value)) * 10) / 10}%`
}

/**
 * Turn a passage box into CSS percentages. PDF boxes use a bottom-left origin; the page uses a
 * top-left origin, so `top` and `bottom` are flipped. `size` is the unscaled page size.
 */
export function highlightBox(
  bbox: [number, number, number, number],
  size: [number, number],
): HighlightStyle {
  const [left, bottom, right, top] = bbox
  const [width, height] = size
  if (width <= 0 || height <= 0) {
    return { left: '0%', top: '0%', width: '0%', height: '0%' }
  }
  const leftPct = (left / width) * 100
  const rightPct = (right / width) * 100
  const topPct = ((height - top) / height) * 100
  const bottomPct = ((height - bottom) / height) * 100
  return {
    left: percent(leftPct),
    top: percent(topPct),
    width: percent(rightPct - leftPct),
    height: percent(bottomPct - topPct),
  }
}
