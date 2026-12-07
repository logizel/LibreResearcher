import path from 'node:path'
import type { PassageId } from '@libre/contracts'
import { localModelThread } from '@libre/core'
import { transformersUrl } from './embed'

export interface RerankCandidate {
  id: PassageId
  text: string
}

/** Puts passages in the order that best answers the query. Higher is better. */
export interface Reranker {
  rank(query: string, passages: RerankCandidate[]): Promise<number[]>
}

/** Scores a query against passages, returning one number per passage. */
export type RerankPipeline = (query: string, texts: string[]) => Promise<number[]>

export interface RerankerOptions {
  dataDir: string
  /** Default `Xenova/ms-marco-MiniLM-L-6-v2`, a cross-encoder. */
  model?: string
  /** Tests replace the model so they never download it. */
  load?: () => Promise<RerankPipeline>
}

const DEFAULT_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2'
/**
 * Pairs scored in one model call. Each pair is padded to the longest, up to 512 tokens. In Electron,
 * 100 long pairs in one call made ONNX Runtime ask for one huge block, and the worker crashed (M2
 * finding 7). Measured in Electron with 100 long pairs: 8 at a time takes 5.8 s and 770 MB, the same
 * time as 16 at a time (1.2 GB).
 */
export const RERANK_BATCH = 8
const cache = new Map<string, Promise<RerankPipeline>>()

/** Runs in the local model thread, like the embedder (M2 finding 5). */
async function defaultLoad(dataDir: string, model: string): Promise<RerankPipeline> {
  const thread = localModelThread({
    transformersUrl: transformersUrl(),
    cacheDir: path.join(dataDir, 'models'),
  })
  return async (query, texts) => {
    const rows = await thread.scorePairs(model, query, texts)
    return rows.map((row) => (row.length === 1 ? (row[0] ?? 0) : (row[1] ?? 0)))
  }
}

function pipelineFor(opts: RerankerOptions): Promise<RerankPipeline> {
  if (opts.load) return opts.load()
  const model = opts.model ?? DEFAULT_MODEL
  const key = `${opts.dataDir}\n${model}`
  let loading = cache.get(key)
  if (!loading) {
    loading = defaultLoad(opts.dataDir, model)
    cache.set(key, loading)
  }
  return loading
}

/**
 * The local cross-encoder. It reads the query and each passage together, so it ranks by meaning
 * rather than by shared words. It loads on the first call and stays in memory.
 */
export function createTransformersReranker(opts: RerankerOptions): Reranker {
  return {
    async rank(query, passages) {
      if (passages.length === 0) return []
      const score = await pipelineFor(opts)
      const scores: number[] = []
      for (let start = 0; start < passages.length; start += RERANK_BATCH) {
        const texts = passages.slice(start, start + RERANK_BATCH).map((passage) => passage.text)
        scores.push(...(await score(query, texts)))
      }
      return scores
    },
  }
}
