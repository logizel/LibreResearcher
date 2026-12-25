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
  /** Why the basic reader read the PDF, when it did. It loses tables, headings and formulas. */
  pdfFallback?: string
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
  year?: number
  cells: EvidenceCell[]
  /** Where the paper's text comes from: its PDF, only its abstract, or nothing yet. */
  text?: 'pdf' | 'abstract' | 'none'
}

export interface EvidenceTable {
  papers: EvidencePaper[]
  /** The cited passages, cut short, by id, to show what a cell rests on. */
  quotes?: Record<string, { page: number; text: string }>
}

export interface PdfAnswer {
  data: Uint8Array
  passage?: Passage
}

/** One paper for the viewer: its details, whether it has a PDF, and the passage asked for. */
export interface PaperAnswer {
  paper: Paper
  hasPdf: boolean
  passage?: Passage
}

/** Counts for the literature home screen. */
export interface LiteratureOverview {
  papers: number
  undecided: number
  included: number
  excluded: number
  /** Papers whose PDF text is stored. */
  withPdf: number
  /** Included papers with any text, PDF or abstract, that evidence can cite. */
  includedWithText: number
  evidence: { suggested: number; confirmed: number; papers: number }
  chatMessages: number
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
