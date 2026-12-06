import { Worker } from 'node:worker_threads'

/**
 * Local models (transformers.js) in a thread of their own.
 *
 * Measured in Electron: embedding 512 passages in batches of 16 blocked the worker's one thread
 * 92% of the time, about 190 ms per batch, so every screen query and every other job waited
 * behind each batch. In this thread, the worker's thread is blocked about 2% of that time, the
 * longest stall is 1 ms, and the total time is the same.
 *
 * One thread holds every model it has loaded, so two callers of the same model share it.
 */
export interface LocalModelThreadOptions {
  /**
   * Where `@huggingface/transformers` is, as a `file:` URL. The package that depends on it
   * resolves it: `import.meta.resolve('@huggingface/transformers')`.
   */
  transformersUrl: string
  /** Where downloaded models are kept, such as `path.join(ctx.dataDir, 'models')`. */
  cacheDir: string
}

export interface EmbedThreadOptions {
  pooling: 'mean' | 'cls' | 'none'
  normalize: boolean
  /** The model's weights, such as `'q8'`. Part of which model is meant. */
  dtype?: string
}

export interface LocalModelThread {
  /** `pipeline('feature-extraction', model)` on `texts`: a flat array and its shape. */
  embed(
    model: string,
    texts: string[],
    opts: EmbedThreadOptions,
  ): Promise<{ data: Float32Array; dims: number[] }>
  /** A cross-encoder's logits for each (query, text) pair: one row per text. */
  scorePairs(model: string, query: string, texts: string[]): Promise<number[][]>
  /** Stops the thread. Calls still waiting fail; a later call starts a new thread. */
  close(): Promise<void>
}

type Request =
  | { kind: 'embed'; model: string; texts: string[]; opts: EmbedThreadOptions }
  | { kind: 'scorePairs'; model: string; query: string; texts: string[] }

type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string }

// Runs in the thread. A string, so no bundler has to know about a second entry file. It loads
// transformers once, keeps each model, and answers one request at a time in order.
const THREAD_CODE = `
const { parentPort, workerData } = require('node:worker_threads')
let transformers
const models = new Map()
const lib = () => (transformers ??= import(workerData.transformersUrl).then((t) => {
  t.env.cacheDir = workerData.cacheDir
  t.env.allowLocalModels = false
  return t
}))
const once = (key, load) => {
  let model = models.get(key)
  if (!model) {
    model = load()
    models.set(key, model)
    // A failed load is tried again by the next request, not cached.
    model.catch(() => models.delete(key))
  }
  return model
}
async function handle(req) {
  const t = await lib()
  if (req.kind === 'embed') {
    const { dtype, ...callOpts } = req.opts
    const extract = await once('embed\\n' + req.model + '\\n' + (dtype ?? ''), () =>
      t.pipeline('feature-extraction', req.model, dtype ? { dtype } : {}))
    const out = await extract(req.texts, callOpts)
    return { data: Float32Array.from(out.data), dims: Array.from(out.dims) }
  }
  if (req.kind === 'scorePairs') {
    const [tokenizer, scorer] = await once('pairs\\n' + req.model, () => Promise.all([
      t.AutoTokenizer.from_pretrained(req.model),
      t.AutoModelForSequenceClassification.from_pretrained(req.model),
    ]))
    const inputs = await tokenizer(req.texts.map(() => req.query), {
      text_pair: req.texts, padding: true, truncation: true,
    })
    const { logits } = await scorer(inputs)
    return logits.tolist()
  }
  throw new Error('Unknown request: ' + req.kind)
}
let queue = Promise.resolve()
parentPort.on('message', ({ id, req }) => {
  queue = queue.then(() => handle(req)).then(
    (value) => parentPort.postMessage({ id, ok: true, value },
      value && value.data instanceof Float32Array ? [value.data.buffer] : []),
    (e) => parentPort.postMessage({ id, ok: false, error: e && e.message ? e.message : String(e) }),
  )
})
`

export function createLocalModelThread(opts: LocalModelThreadOptions): LocalModelThread {
  let worker: Worker | null = null
  let nextId = 0
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

  const failAll = (error: Error) => {
    for (const p of pending.values()) p.reject(error)
    pending.clear()
  }

  const start = (): Worker => {
    const w = new Worker(THREAD_CODE, { eval: true, workerData: { ...opts } })
    // The thread must not keep the process alive; waiting calls are failed when it ends.
    w.unref()
    w.on('message', (reply: Reply) => {
      const p = pending.get(reply.id)
      if (!p) return
      pending.delete(reply.id)
      if (reply.ok) p.resolve(reply.value)
      else p.reject(new Error(reply.error))
    })
    w.on('error', (e) => {
      if (worker === w) worker = null
      failAll(new Error(`The local model thread failed: ${e.message}`))
    })
    w.on('exit', (code) => {
      if (worker !== w) return
      worker = null
      failAll(new Error(`The local model thread stopped (exit code ${code}).`))
    })
    return w
  }

  const call = <T>(req: Request): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      worker ??= start()
      const id = nextId++
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      worker.postMessage({ id, req })
    })

  return {
    embed: (model, texts, embedOpts) => call({ kind: 'embed', model, texts, opts: embedOpts }),
    scorePairs: (model, query, texts) => call({ kind: 'scorePairs', model, query, texts }),
    async close() {
      const w = worker
      worker = null
      failAll(new Error('The local model thread was closed.'))
      await w?.terminate()
    },
  }
}

const shared = new Map<string, LocalModelThread>()

/** The one thread for these options in this process, so each model is loaded only once. */
export function localModelThread(opts: LocalModelThreadOptions): LocalModelThread {
  const key = `${opts.transformersUrl}\n${opts.cacheDir}`
  let thread = shared.get(key)
  if (!thread) {
    thread = createLocalModelThread(opts)
    shared.set(key, thread)
  }
  return thread
}
