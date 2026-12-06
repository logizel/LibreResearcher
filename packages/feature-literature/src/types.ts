import type {
  EvidenceCell,
  Paper,
  PaperId,
  Passage,
  ScreeningDecision,
  SearchLogEntry,
} from '@libre/contracts'

// Shapes shared by the worker's queries and the screens. Browser-safe: types only.

export interface PaperListRow {
  paper: Paper
  included: boolean | null
  pdfStatus: 'pending' | 'ok' | 'failed' | null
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
}

export interface EvidenceTable {
  papers: EvidencePaper[]
}

export interface PdfAnswer {
  data: Uint8Array
  passage?: Passage
}
