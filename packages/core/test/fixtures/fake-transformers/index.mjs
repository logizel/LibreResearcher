// A stand-in for @huggingface/transformers in the local model thread's tests: no download, and
// inputs that make it fail, crash or keep its thread busy.
export const env = { cacheDir: '', allowLocalModels: true }
const loads = { embed: 0, pairs: 0 }

function special(text) {
  if (text === 'throw') throw new Error('bad input')
  if (text === 'crash') process.exit(7)
  if (text === 'busy') {
    const until = Date.now() + 300
    while (Date.now() < until) {}
  }
}

export async function pipeline(task, model, options) {
  if (model === 'missing') throw new Error('model not found')
  // Tells the test where models would be kept.
  if (model === 'where') throw new Error(`cache: ${env.cacheDir}`)
  loads.embed++
  return async (texts, opts) => {
    texts.forEach(special)
    // One row per text: its length, how many models loaded, and whether the call options arrived.
    const rows = texts.map((t) => [t.length, loads.embed, opts.normalize ? 1 : 0])
    if (task !== 'feature-extraction' || options.dtype !== 'q8') throw new Error('wrong load')
    return { data: Float32Array.from(rows.flat()), dims: [texts.length, 3] }
  }
}

export const AutoTokenizer = {
  async from_pretrained() {
    loads.pairs++
    return async (queries, { text_pair }) => queries.map((q, i) => `${q}|${text_pair[i]}`)
  },
}

export const AutoModelForSequenceClassification = {
  async from_pretrained() {
    return async (pairs) => ({
      logits: { tolist: () => pairs.map((p) => [p.length, env.allowLocalModels ? 1 : 0]) },
    })
  },
}
