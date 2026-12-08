import type { ArgumentMap, GapId, ModelRef, PaperId, PassageId } from '@libre/contracts'

// Shapes shared by the worker's queries and the screens. Browser-safe: types only.

export interface GapRow {
  id: GapId
  kind: 'empty_cell' | 'contradiction' | 'unexplored_future_work'
  description: string
  evidence: PassageId[]
  proposedBy: ModelRef
  score: number | null
  reviews: { reviewer: ModelRef; score: number; reason: string }[]
}

export interface IdeasOverview {
  gaps: GapRow[]
  debates: { map: ArgumentMap; priorWork: string[] }[]
  chosenGapId: GapId | null
  /** The passages that gaps and arguments cite, by id. */
  passages: Record<string, { paperId: PaperId; page: number; text: string; cite?: string }>
  /** The confirmed evidence table that gap finding reads: how many cells, from how many papers. */
  evidence?: { cells: number; papers: number }
}
