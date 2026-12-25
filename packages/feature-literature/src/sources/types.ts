import type { AppSettings, Paper, SecretId, SourceId } from '@libre/contracts'

/** One source's JSON API, with rate limits and caching applied. */
export interface SourceHttp {
  get<T>(
    source: SourceId,
    url: string,
    opts?: { headers?: Record<string, string>; ttlMs?: number; signal?: AbortSignal },
  ): Promise<T>
  /** For APIs that answer XML, such as arXiv. Same limits and cache as `get`. */
  getText(
    source: SourceId,
    url: string,
    opts?: { headers?: Record<string, string>; ttlMs?: number; signal?: AbortSignal },
  ): Promise<string>
}

/** What every source client may use. */
export interface SourceContext {
  http: SourceHttp
  secret(id: SecretId): string | null
  settings: AppSettings
  signal?: AbortSignal
  progress?(message: string): void
}

/** A paper as a source returns it: no id yet, and the ids that source knows. */
export type SourcePaper = Omit<Paper, 'id'> & {
  sourceIds?: Partial<Record<SourceId, string>>
}

export interface SearchRequest {
  text: string
  yearFrom?: number
  yearTo?: number
  limit: number
  signal?: AbortSignal
}

export interface CitationResult {
  references: SourcePaper[]
  citing: SourcePaper[]
}

/** One scholarly API. `citations` is present only for the two with a citation graph. */
export interface SourceClient {
  id: SourceId
  /** A source that refuses every search without this key. It is skipped when the key is missing. */
  needsKey?: SecretId
  search(req: SearchRequest, ctx: SourceContext): Promise<SourcePaper[]>
  citations?(paper: Paper, ctx: SourceContext): Promise<CitationResult>
}
