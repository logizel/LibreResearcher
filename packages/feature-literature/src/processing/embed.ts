import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { localModelThread } from '@libre/core'

export interface EmbedOptions {
  signal?: AbortSignal
}

/** Turns text into vectors on this laptop. */
export interface Embedder {
  dimensions: number
  embed(texts: string[], opts?: EmbedOptions): Promise<Float32Array[]>
}

/** What transformers.js gives back: a flat array and its shape. */
export interface EmbedTensor {
  data: Float32Array | number[]
  dims: number[]
}

export type EmbedPipeline = (
  texts: string[],
  opts: { pooling: 'mean'; normalize: boolean },
) => Promise<EmbedTensor>

export interface EmbedderOptions {
  /** The app's folder. Models are cached under its `models` folder. */
  dataDir: string
  /** Default `Xenova/all-MiniLM-L6-v2`, which gives 384 dimensions. */
  model?: string
  /** Tests replace the model so they never download it. */
  load?: () => Promise<EmbedPipeline>
}

const DEFAULT_MODEL = 'Xenova/all-MiniLM-L6-v2'

/** Where `@huggingface/transformers` is, as the thread needs it: this package depends on it. */
export function transformersUrl(): string {
  return pathToFileURL(createRequire(import.meta.url).resolve('@huggingface/transformers')).href
}
const BATCH = 16
const cache = new Map<string, Promise<EmbedPipeline>>()

/**
 * The model runs in a thread of its own (`localModelThread` from core), so a whole library's
 * embeddings do not hold up every screen and job (M2 finding 5).
 */
async function defaultLoad(dataDir: string, model: string): Promise<EmbedPipeline> {
  const thread = localModelThread({
    transformersUrl: transformersUrl(),
    cacheDir: path.join(dataDir, 'models'),
  })
  return async (texts, opts) => thread.embed(model, texts, { ...opts, dtype: 'q8' })
}

function pipelineFor(opts: EmbedderOptions): Promise<EmbedPipeline> {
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
 * The local embedding model. It loads on the first call and stays in memory. Texts go through in
 * batches of 16 so a long paper does not use all the memory.
 */
export function createTransformersEmbedder(opts: EmbedderOptions): Embedder {
  return {
    dimensions: 384,

    async embed(texts, embedOpts = {}) {
      if (texts.length === 0) return []
      const extract = await pipelineFor(opts)
      const vectors: Float32Array[] = []

      for (let start = 0; start < texts.length; start += BATCH) {
        embedOpts.signal?.throwIfAborted()
        const batch = texts.slice(start, start + BATCH)
        const out = await extract(batch, { pooling: 'mean', normalize: true })
        const data = out.data instanceof Float32Array ? out.data : Float32Array.from(out.data)
        const width = out.dims[out.dims.length - 1] ?? 384
        for (let row = 0; row < batch.length; row++) {
          vectors.push(data.slice(row * width, (row + 1) * width))
        }
      }

      return vectors
    },
  }
}
