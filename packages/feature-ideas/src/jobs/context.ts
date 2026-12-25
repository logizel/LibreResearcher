import type { JobContext, Passage, PassageId } from '@libre/contracts'
import { assembleContext } from '@libre/core'
import { readableCitations, shortCite } from '../cite'

/** At most this many passages go into one prompt, so a large table still fits a model. */
const MAX_PASSAGES = 80
/**
 * The whole context in characters, about 6,000 tokens. Free tiers often allow 8,000 tokens a
 * minute, prompt and answer together, so a larger prompt fails before the model reads it.
 */
const BUDGET = 24_000
/** The table's part of it. The rest is for the passages, which the table alone would push out. */
const TABLE_BUDGET = 15_000
const VALUE_CHARS = 160
/** What a gap is found in: what each paper found, and when it holds. The rest goes first. */
const KEEP = new Set(['result', 'conditions'])
/** Nearly every passage fits whole: an abstract states its finding last. */
const PASSAGE_CHARS = 3_000

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

export interface EvidenceContext {
  text: string
  /**
   * The passage a model cited: a short label it was shown ("E3", "[E3]") or a full id from the
   * table. Undefined for anything else, so a made-up id is dropped.
   */
  resolve(cited: string): PassageId | undefined
  /** The short label the model saw for a passage, such as "E3". */
  label(id: PassageId): string
  /** Model text for people: labels and ids become the papers they come from. */
  readable(text: string): string
  cells: number
}

/**
 * The confirmed evidence table as the gap finder sees it: one line per paper, each cell with a
 * short label for its passage ("E3" instead of a 40-character id), then as many of the passages as
 * fit the budget. Hidden text never reaches a port, so never here.
 */
export async function evidenceContext(
  ctx: Pick<JobContext, 'ports' | 'signal'>,
  extra = '',
): Promise<EvidenceContext> {
  const cells = await ctx.ports.evidence.getConfirmedTable()
  const byPaper = new Map<string, typeof cells>()
  for (const cell of cells) {
    const list = byPaper.get(cell.paperId) ?? []
    list.push(cell)
    byPaper.set(cell.paperId, list)
  }

  const labels = new Map<PassageId, string>()
  const ids = new Map<string, PassageId>()
  const labelOf = (id: PassageId) => {
    let label = labels.get(id)
    if (!label) {
      label = `E${labels.size + 1}`
      labels.set(id, label)
      ids.set(label, id)
    }
    return label
  }

  const rows: { name: string; list: typeof cells }[] = []
  const citeByPassage = new Map<PassageId, string>()
  for (const [paperId, list] of byPaper) {
    ctx.signal.throwIfAborted()
    const paper = await ctx.ports.papers.getPaper(paperId as Passage['paperId'])
    if (paper) for (const c of list) citeByPassage.set(c.passageId, shortCite(paper))
    rows.push({ name: paper ? `${cut(paper.title, 90)} (${paper.year})` : paperId, list })
  }
  // Every paper stays in the table. When it is too long, the method, dataset and metric get
  // shorter first, then go, and only then the results get shorter.
  const table = (keep: number, rest: number) =>
    rows
      .map(({ name, list }) => {
        const parts = list
          .map((c) => ({ c, max: KEEP.has(c.column) ? keep : rest }))
          .filter(({ max }) => max > 0)
          .map(({ c, max }) => `${c.column}: ${cut(c.value, max)} [${labelOf(c.passageId)}]`)
        return `- ${name}: ${parts.join('; ')}`
      })
      .join('\n')
  for (const c of cells) labelOf(c.passageId)
  let lines = ''
  for (const [keep, rest] of [
    [VALUE_CHARS, VALUE_CHARS],
    [VALUE_CHARS, 50],
    [VALUE_CHARS, 0],
    [100, 0],
    [60, 0],
  ] as const) {
    lines = table(keep, rest)
    if (lines.length <= TABLE_BUDGET) break
  }

  const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined
  const inputs = [`### Evidence table\n${lines}`, extra].filter(Boolean).join('\n\n')
  const base = assembleContext({ brief, inputs })

  // Passages, most cited first and results before methods, while they fit. Each is shown under its label.
  const uses = new Map<PassageId, number>()
  for (const c of cells)
    uses.set(c.passageId, (uses.get(c.passageId) ?? 0) + (KEEP.has(c.column) ? 2 : 1))
  const order = [...uses.keys()].sort((a, b) => (uses.get(b) ?? 0) - (uses.get(a) ?? 0))
  const passages: Passage[] = []
  let size = base.length
  for (const passage of await loadPassages(ctx, order.slice(0, MAX_PASSAGES))) {
    const text = cut(passage.text, PASSAGE_CHARS)
    if (size + text.length + 12 > BUDGET) continue
    size += text.length + 12
    passages.push({ ...passage, id: labelOf(passage.id) as PassageId, text })
  }

  const resolve = (cited: string): PassageId | undefined => {
    const clean = cited
      .trim()
      .replace(/^\[|\]$/g, '')
      .trim()
    const byLabel = ids.get(clean.toUpperCase())
    if (byLabel) return byLabel
    return labels.has(clean as PassageId) ? (clean as PassageId) : undefined
  }

  return {
    text: assembleContext({ brief, inputs, passages }),
    resolve,
    label: (id) => labels.get(id) ?? id,
    readable: (text) =>
      readableCitations(text, (token) => {
        const id = resolve(token)
        return id ? citeByPassage.get(id) : undefined
      }),
    cells: cells.length,
  }
}

export async function loadPassages(
  ctx: Pick<JobContext, 'ports' | 'signal'>,
  ids: PassageId[],
): Promise<Passage[]> {
  const passages: Passage[] = []
  for (const id of ids) {
    ctx.signal.throwIfAborted()
    const passage = await ctx.ports.passages.getPassage(id)
    if (passage) passages.push(passage)
  }
  return passages
}
