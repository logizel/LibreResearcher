import path from 'node:path'
import type { PassageId } from '@libre/contracts'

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

type TokenizerLike = (
  text: string[],
  opts: { text_pair: string[]; padding: boolean; truncation: boolean },
) => Promise<unknown>

type ScorerLike = (inputs: unknown) => Promise<{ logits: { tolist(): number[][] } }>

interface TransformersModule {
  env: { cacheDir: string; allowLocalModels: boolean }
  AutoTokenizer: { from_pretrained(model: string): Promise<TokenizerLike> }
  AutoModelForSequenceClassification: { from_pretrained(model: string): Promise<ScorerLike> }
}

async function defaultLoad(dataDir: string, model: string): Promise<RerankPipeline> {
  const transformers = (await import('@huggingface/transformers')) as unknown as TransformersModule
  transformers.env.cacheDir = path.join(dataDir, 'models')
  transformers.env.allowLocalModels = false
  const tokenizer = await transformers.AutoTokenizer.from_pretrained(model)
  const scorer = await transformers.AutoModelForSequenceClassification.from_pretrained(model)

  return async (query, texts) => {
    const inputs = await tokenizer(
      texts.map(() => query),
      {
        text_pair: texts,
        padding: true,
        truncation: true,
      },
    )
    const { logits } = await scorer(inputs)
    return logits.tolist().map((row) => (row.length === 1 ? row[0] : row[1]))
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
