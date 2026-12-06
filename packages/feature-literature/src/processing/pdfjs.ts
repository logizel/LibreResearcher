/// <reference path="../pdfjs-worker.d.ts" />
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api'
import { flagsForStyles, type TextStyle } from './hidden'
import type { ExtractedText } from './types'

type Box = [number, number, number, number]

interface Line {
  text: string
  bbox: Box
  hidden: boolean
  /** Baseline y, in PDF points. */
  y: number
  size: number
}

function union(a: Box, b: Box): Box {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
}

/** PDF.js gives colors as `#rrggbb`, as a packed number, or as three channels. */
function parseRgb(arg: unknown): [number, number, number] | undefined {
  if (typeof arg === 'string' && /^#[0-9a-f]{6}$/i.test(arg)) {
    const n = Number.parseInt(arg.slice(1), 16)
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  if (typeof arg === 'number' && Number.isFinite(arg)) {
    return [((arg >> 16) & 255) / 255, ((arg >> 8) & 255) / 255, (arg & 255) / 255]
  }
  if (Array.isArray(arg) && arg.length >= 3) {
    const channels = arg.slice(0, 3).map(Number)
    if (!channels.every(Number.isFinite)) return undefined
    const scale = channels.some((value) => value > 1) ? 255 : 1
    return [channels[0] / scale, channels[1] / scale, channels[2] / scale]
  }
  return undefined
}

/** One style per `showText`, in the order the page draws its text. */
function stylesOf(
  OPS: Record<string, number>,
  fnArray: number[],
  argsArray: unknown[][],
): TextStyle[] {
  let renderMode: number | undefined
  let fillRgb: [number, number, number] | undefined
  let fontSize = 12
  const styles: TextStyle[] = []
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i] ?? []
    if (fn === OPS.setFillRGBColor) fillRgb = parseRgb(args[0])
    else if (fn === OPS.setFillGray) {
      const gray = Number(args[0])
      if (Number.isFinite(gray)) fillRgb = [gray, gray, gray]
    } else if (fn === OPS.setTextRenderingMode) renderMode = Number(args[0])
    else if (fn === OPS.setFont) {
      const size = Number(args[1])
      if (size > 0) fontSize = size
    } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
      styles.push({ renderMode, fillRgb, fontSize })
    }
  }
  return styles
}

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return 'str' in item && typeof item.str === 'string'
}

/** Join text items into lines, then lines into paragraphs. */
function pagePassages(
  page: number,
  view: number[],
  items: (TextItem | TextMarkedContent)[],
  styles: TextStyle[],
): ExtractedText[] {
  const flags = flagsForStyles(styles, items.length)
  const width = view[2] ?? 612
  const height = view[3] ?? 792

  const lines: Line[] = []
  let current: Line | null = null
  let previousHadEol = false

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!isTextItem(item) || item.str === '') continue
    const [, , , d, e, f] = item.transform
    const size = Math.abs(d) || Math.abs(item.height) || 12
    const bbox: Box = [e, f, e + item.width, f + item.height]
    const offPage = bbox[0] < 0 || bbox[1] < 0 || bbox[2] > width || bbox[3] > height
    const hidden = (flags?.[i] ?? false) || size < 4 || offPage

    if (!current || previousHadEol || Math.abs(f - current.y) > 0.5 * current.size) {
      if (current) lines.push(current)
      current = { text: item.str, bbox, hidden, y: f, size }
    } else {
      const gap = !/\s$/.test(current.text) && !/^\s/.test(item.str) ? ' ' : ''
      current.text += gap + item.str
      current.bbox = union(current.bbox, bbox)
      current.hidden = current.hidden || hidden
    }
    previousHadEol = item.hasEOL === true
  }
  if (current) lines.push(current)

  const passages: ExtractedText[] = []
  let group: Line | null = null
  const flush = () => {
    if (!group) return
    const text = group.text.trim()
    if (text) passages.push({ text, page, bbox: group.bbox, hidden: group.hidden, kind: 'text' })
    group = null
  }

  for (const line of lines) {
    const gap = group ? Math.abs(group.y - line.y) : 0
    const limit = group ? 1.8 * Math.max(group.size, line.size) : 0
    if (!group || group.hidden !== line.hidden || gap > limit || group.text.length > 1200) {
      flush()
      group = line
      continue
    }
    group = {
      text: `${group.text} ${line.text}`,
      bbox: union(group.bbox, line.bbox),
      hidden: group.hidden || line.hidden,
      y: line.y,
      size: line.size,
    }
  }
  flush()

  return passages
}

/**
 * Read a PDF on this laptop and return its text as passages, with a bbox for each one. Text that is
 * invisible, white, tiny or off the page is flagged `hidden` so it never reaches an agent.
 */
export async function extractPdf(
  data: Uint8Array,
  opts: { signal?: AbortSignal } = {},
): Promise<ExtractedText[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // In Electron's utility process (the app's worker) PDF.js thinks it runs in a browser and asks
  // for a worker file. Given the worker code here, it runs on this thread, as it does in Node.
  const scope = globalThis as { pdfjsWorker?: unknown }
  scope.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  const loading = pdfjs.getDocument({
    data,
    useSystemFonts: false,
    disableFontFace: true,
    disableAutoFetch: true,
  })
  const doc = await loading.promise

  try {
    const passages: ExtractedText[] = []
    for (let number = 1; number <= doc.numPages; number++) {
      opts.signal?.throwIfAborted()
      const page = await doc.getPage(number)
      const [content, ops] = await Promise.all([page.getTextContent(), page.getOperatorList()])
      const styles = stylesOf(
        pdfjs.OPS as unknown as Record<string, number>,
        ops.fnArray,
        ops.argsArray,
      )
      passages.push(...pagePassages(number, page.view, content.items, styles))
      page.cleanup()
    }
    return passages
  } finally {
    await loading.destroy()
  }
}

/** The pages that contain any hidden text, for checking text from another extractor. */
export async function hiddenPages(
  data: Uint8Array,
  opts: { signal?: AbortSignal } = {},
): Promise<Set<number>> {
  const passages = await extractPdf(data, opts)
  return new Set(passages.filter((passage) => passage.hidden).map((passage) => passage.page))
}
