import type { ArgumentMap, GapId, ModelRef, PaperId, PassageId } from '@libre/contracts'

// Shapes shared by the worker's queries and the screens. Browser-safe: types and labels.

export interface GapRow {
  id: GapId
  kind: 'empty_cell' | 'contradiction' | 'unexplored_future_work'
  description: string
  evidence: PassageId[]
  proposedBy: ModelRef
  score: number | null
  reviews: { reviewer: ModelRef; score: number; reason: string }[]
}

/** A paper that answers a gap, or part of it, with its own words. */
export interface NoveltyMatch {
  title: string
  /** "Gromov 2023", or null for a paper that is not stored. */
  cite: string | null
  where: 'library' | 'online'
  /** For a paper of the library: the passage that holds the quote. */
  passageId?: PassageId
  answers: 'fully' | 'partly'
  quote: string
  why: string
}

/**
 * What the novelty check found. `answered` always has a quote that is really in the source.
 * `not_checked` means that it could not look, which is not the same as finding nothing.
 */
export interface Novelty {
  verdict: 'answered' | 'partly' | 'not_found' | 'not_checked'
  /** One or two sentences for the researcher. */
  summary: string
  question: string | null
  queries: string[]
  /** How many passages of the library were compared. */
  library: number
  online: { papers: number; searched: string[]; failed: { source: string; message: string }[] }
  matches: NoveltyMatch[]
}

export interface IdeasOverview {
  gaps: GapRow[]
  debates: { map: ArgumentMap; priorWork: string[]; novelty?: Novelty | null }[]
  chosenGapId: GapId | null
  /** The passages that gaps and arguments cite, by id. */
  passages: Record<string, { paperId: PaperId; page: number; text: string; cite?: string }>
  /** The confirmed evidence table that gap finding reads: how many cells, from how many papers. */
  evidence?: { cells: number; papers: number }
}

/** The novelty verdict in a few words, for a label next to a gap. */
export const NOVELTY_LABEL: Record<
  Novelty['verdict'],
  { text: string; tone: 'danger' | 'warning' | 'muted' }
> = {
  answered: { text: 'Already answered', tone: 'danger' },
  partly: { text: 'Partly answered', tone: 'warning' },
  not_found: { text: 'No earlier work found', tone: 'muted' },
  not_checked: { text: 'Not checked for earlier work', tone: 'warning' },
}
