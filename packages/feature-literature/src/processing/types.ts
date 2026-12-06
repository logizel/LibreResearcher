/** One piece of text taken from a PDF, ready to become a passage. */
export interface ExtractedText {
  text: string
  page: number
  /** `[x0, y0, x1, y1]` in PDF points, origin bottom-left. */
  bbox: [number, number, number, number]
  hidden: boolean
  /** The section heading in force, when the extractor knows it. */
  section?: string
  kind: 'text' | 'table'
}
