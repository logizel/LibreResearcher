import type { Run } from './experiments'
import type { PaperId, PassageId, RunId } from './ids'
import type { EvidenceCell, Paper, Passage, PassageHit } from './literature'

/**
 * Provided by literature. Passages flagged `hiddenTextFlag` are hidden from agents: neither method
 * ever returns them (`getPassage` gives `null`).
 */
export interface PassagesPort {
  getPassage(id: PassageId): Promise<Passage | null>
  searchPassages(q: { text: string; limit?: number; paperIds?: PaperId[] }): Promise<PassageHit[]>
}

/** Provided by literature. */
export interface PapersPort {
  getPaper(id: PaperId): Promise<Paper | null>
  listPapers(f?: { included?: boolean }): Promise<Paper[]>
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
}

/** Thrown when code uses a port that no module provided. */
export class PortUnavailableError extends Error {
  readonly port: keyof Ports

  constructor(port: keyof Ports) {
    super(`Port "${port}" is not available: no module provides it`)
    this.name = 'PortUnavailableError'
    this.port = port
  }
}
