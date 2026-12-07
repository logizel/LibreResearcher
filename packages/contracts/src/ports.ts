import type { Run } from './experiments'
import type { Gap } from './ideas'
import type { PaperId, PassageId, RunId } from './ids'
import type { EvidenceCell, Paper, Passage, PassageHit, SearchLogEntry } from './literature'
import type { ResearchBrief } from './project'

/**
 * Provided by literature. Passages flagged `hiddenTextFlag` are hidden from agents: no method ever
 * returns them (`getPassage` gives `null`).
 */
export interface PassagesPort {
  getPassage(id: PassageId): Promise<Passage | null>
  /**
   * The passages that best answer `text`, best first: keyword and meaning search, then a reranker.
   *
   * - Blank `text` returns `[]`. To read passages without a question, use `listPassages`.
   * - `limit` is kept between 8 and 15. Without it, 12 come back (or fewer, if fewer match).
   * - `paperIds` keeps only passages of those papers.
   */
  searchPassages(q: { text: string; limit?: number; paperIds?: PaperId[] }): Promise<PassageHit[]>
  /**
   * Visible passages in reading order, without a question: of the given papers, or of every paper.
   * At most `limit` (default 500). Added later, so it is optional: check that it is there.
   */
  listPassages?(q: { paperIds?: PaperId[]; limit?: number }): Promise<Passage[]>
}

/** Provided by literature. */
export interface PapersPort {
  getPaper(id: PaperId): Promise<Paper | null>
  listPapers(f?: { included?: boolean }): Promise<Paper[]>
  /** The research brief of the newest approved plan, or null before one is approved. Optional. */
  getBrief?(): Promise<ResearchBrief | null>
  /**
   * Every query sent to a source, oldest first: for the search methodology and the AI-use
   * statement. Optional.
   */
  listSearchLog?(): Promise<SearchLogEntry[]>
}

/** Provided by literature. */
export interface EvidencePort {
  getConfirmedTable(): Promise<EvidenceCell[]>
}

/** Provided by experiments. */
export interface RunsPort {
  getRun(id: RunId): Promise<Run | null>
  listRuns(): Promise<Run[]>
}

/** Provided by ideas, used by writing and experiments. */
export interface IdeasPort {
  /** The gap the researcher chose, or null while none is chosen. */
  getChosenGap(): Promise<Gap | null>
  listGaps(): Promise<Gap[]>
}

/** Provided by literature, used by the idea debate's novelty checker. */
export interface SearchPort {
  searchPapers(q: {
    text: string
    yearFrom?: number
    yearTo?: number
    limit?: number
  }): Promise<Paper[]>
}

/** Provided by literature, used by the similarity check. */
export interface EmbedPort {
  embed(texts: string[]): Promise<Float32Array[]>
}

export type Ports = {
  passages: PassagesPort
  papers: PapersPort
  evidence: EvidencePort
  runs: RunsPort
  search: SearchPort
  embed: EmbedPort
  ideas: IdeasPort
}

const portNames: Record<keyof Ports, true> = {
  passages: true,
  papers: true,
  evidence: true,
  runs: true,
  search: true,
  embed: true,
  ideas: true,
}
/** Every port, for code that wires them. */
export const PORT_NAMES = Object.keys(portNames) as (keyof Ports)[]

/** Thrown when code uses a port that no module provided. */
export class PortUnavailableError extends Error {
  readonly port: keyof Ports

  constructor(port: keyof Ports) {
    super(`Port "${port}" is not available: no module provides it`)
    this.name = 'PortUnavailableError'
    this.port = port
  }
}
