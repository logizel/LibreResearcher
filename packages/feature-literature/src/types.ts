import type {
  EvidenceCell,
  Paper,
  PaperId,
  Passage,
  PassageId,
  ScreeningDecision,
  SearchLogEntry,
} from '@libre/contracts'

// Shapes shared by the worker's queries and the screens. Browser-safe: types only.

export interface PaperListRow {
  paper: Paper
  included: boolean | null
  pdfStatus: 'pending' | 'ok' | 'failed' | null
  /** Why processing failed, when it did. */
  pdfError?: string | null
  agent?: ScreeningDecision
  researcher?: ScreeningDecision
}

export interface PaperListAnswer {
  papers: PaperListRow[]
  searchLog: SearchLogEntry[]
}

export interface EvidencePaper {
  paperId: PaperId
  title: string
  cells: EvidenceCell[]
  /** Whether the paper's PDF was read: null or pending, not tried yet. */
  pdfStatus: 'pending' | 'ok' | 'failed' | null
  /** Why reading the PDF failed, without addresses. */
  pdfError: string | null
}

export interface EvidenceTable {
  papers: EvidencePaper[]
}

export interface PdfAnswer {
  data: Uint8Array
  passage?: Passage
}

export interface ChatAnswer {
  messages: {
    id: string
    role: 'researcher' | 'assistant'
    text: string
    passageIds: PassageId[]
    createdAt: number
  }[]
  /** The cited passages, by id, with their paper. */
  sources: Record<string, { paperId: PaperId; title: string; page: number; text: string }>
}
