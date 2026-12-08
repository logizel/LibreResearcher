import type {
  EvidenceCell,
  JobContext,
  Paper,
  Passage,
  PassageId,
  ResearchBrief,
  Run,
  RunId,
} from '@libre/contracts'
import { assembleContext } from '@libre/core'
import { shortCite } from '../cite'

/**
 * The whole context in characters, about 4,500 tokens. Free tiers often allow 8,000 tokens a
 * minute, prompt and answer together, so a larger prompt fails before the model reads it.
 */
const BUDGET = 18_000
const VALUE_CHARS = 140
const PASSAGE_CHARS = 700

const GROUP = /\s*[[(]\s*[PR]\d+(?:\s*[,;]\s*[PR]\d+)*\s*[\])]/gi
/** A label on its own, not part of a name such as "CroSearch-R1" or "P100-GPU". */
const ALONE = /(?<![\w-])([PR]\d+)(?![\w-])/g
/** Labels joined into a range or list in the prose: "R1 through R8", "R2 and R3". */
const RUN_RANGE = /(?<![\w-])R\d+(?:\s*(?:,|and|to|through|–|-)\s*R\d+)+(?![\w-])/g

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** Short labels for long ids ("P3" for a passage id), and the way back. */
function labeller<T extends string>(prefix: string) {
  const labels = new Map<T, string>()
  const ids = new Map<string, T>()
  return {
    label(id: T): string {
      let label = labels.get(id)
      if (!label) {
        label = `${prefix}${labels.size + 1}`
        labels.set(id, label)
        ids.set(label, id)
      }
      return label
    },
    /** A label it gave ("P3", "[p3]") or an id it labelled. Undefined for anything else. */
    resolve(cited: string): T | undefined {
      const clean = cited
        .trim()
        .replace(/^\[|\]$/g, '')
        .trim()
      return ids.get(clean.toUpperCase()) ?? (labels.has(clean as T) ? (clean as T) : undefined)
    },
  }
}

export interface DraftContext {
  text: string
  passage(cited: string): PassageId | undefined
  run(cited: string): RunId | undefined
  /** The labels a model wrote in the text itself, such as "[P3, R1]". Only labels in brackets or
   * on their own count: "CroSearch-R1" names a model. */
  citedIn(text: string): string[]
  /**
   * Text the model wrote, for people. The labels it copied into the prose become the papers they
   * come from: "as shown in P3" reads "as shown in Najm et al. 2026", and "[P3, R1]" reads
   * "(Najm et al. 2026)". Run labels and unknown labels are left out.
   *
   * In a claim, labels in brackets are dropped instead: the claim carries its sources, and the
   * export prints them as a citation, so "(Najm et al. 2026)" would show twice.
   *
   * The citations are held as placeholders without digits until `restore`, so a check for made-up
   * numbers in between does not take the year of a citation for a claim's number.
   */
  clean(
    text: string,
    opts?: { claim?: boolean },
  ): { text: string; restore: (checked: string) => string }
}

/** A placeholder for the nth citation: private-use characters around letters, no digits. */
function hold(n: number): string {
  let letters = ''
  for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) {
    letters = String.fromCharCode(97 + ((i - 1) % 26)) + letters
  }
  return `\uE000${letters}\uE001`
}
const HELD = /\uE000[a-z]+\uE001/g

/**
 * What the drafting model sees for one section: the evidence table (one line per paper, each
 * cell with the label of its passage), the runs, and as many passages as fit, most relevant first.
 */
export async function draftContext(
  ctx: Pick<JobContext, 'ports' | 'signal'>,
  opts: {
    brief?: ResearchBrief
    evidence: EvidenceCell[]
    runs: Run[]
    /** Passages in the order they matter: the gap's, the best matches, then the table's. */
    passages: Passage[]
  },
): Promise<DraftContext> {
  const passages = labeller<PassageId>('P')
  const runs = labeller<RunId>('R')

  // The paper behind each passage label, to turn labels in the prose into citations.
  const citeOf = new Map<PassageId, string>()
  const paperCache = new Map<string, Paper | null>()
  const getPaper = async (id: Passage['paperId']) => {
    if (!paperCache.has(id)) paperCache.set(id, (await ctx.ports.papers.getPaper(id)) ?? null)
    return paperCache.get(id) ?? null
  }

  const byPaper = new Map<string, EvidenceCell[]>()
  for (const cell of opts.evidence) {
    byPaper.set(cell.paperId, [...(byPaper.get(cell.paperId) ?? []), cell])
  }
  const lines: string[] = []
  for (const [paperId, cells] of byPaper) {
    ctx.signal.throwIfAborted()
    const paper = await getPaper(paperId as Passage['paperId'])
    const name = paper ? `${cut(paper.title, 80)} (${paper.year})` : paperId
    if (paper) for (const c of cells) citeOf.set(c.passageId, shortCite(paper))
    const parts = cells.map(
      (c) => `${c.column}: ${cut(c.value, VALUE_CHARS)} [${passages.label(c.passageId)}]`,
    )
    lines.push(`- ${name}: ${parts.join('; ')}`)
  }

  const runLines = opts.runs.map((r) => {
    const metrics = Object.entries(r.metrics)
      .map(([k, v]) => `${k}=${typeof v === 'number' ? Number(v.toPrecision(4)) : v}`)
      .join(', ')
    return `- [${runs.label(r.id)}] ${r.kept ? 'kept' : 'discarded'}; ${metrics}; change: ${cut(r.methodDiff, 200)}`
  })
  const inputs = [
    `### Evidence table\n${lines.join('\n') || 'Empty.'}`,
    `### Experiment runs\n${runLines.join('\n') || 'None.'}`,
  ].join('\n\n')

  let size = assembleContext({ brief: opts.brief, inputs }).length
  const shown: Passage[] = []
  for (const p of opts.passages) {
    const text = cut(p.text, PASSAGE_CHARS)
    if (size + text.length + 12 > BUDGET) break
    size += text.length + 12
    shown.push({ ...p, id: passages.label(p.id) as PassageId, text })
  }
  for (const p of opts.passages) {
    if (citeOf.has(p.id)) continue
    const paper = await getPaper(p.paperId)
    if (paper) citeOf.set(p.id, shortCite(paper))
  }
  const cite = (label: string) => {
    const id = passages.resolve(label)
    return id ? citeOf.get(id) : undefined
  }

  return {
    text: assembleContext({ brief: opts.brief, inputs, passages: shown }),
    passage: passages.resolve,
    run: runs.resolve,
    citedIn: (text) => [
      ...new Set([
        ...(text.match(GROUP) ?? []).flatMap((g) => g.match(/[PR]\d+/gi) ?? []),
        ...[...text.matchAll(ALONE)].map((m) => m[1] as string),
      ]),
    ],
    clean: (text, opts) => {
      const held = new Map<string, string>()
      const keep = (value: string) => {
        const key = hold(held.size)
        held.set(key, value)
        return key
      }
      const out = text
        // A group of labels in brackets: "[P3, R1]" or "(P1; P2)".
        .replace(GROUP, (group: string) => {
          // A claim carries its sources itself, and the export prints them as a citation.
          if (opts?.claim) return ''
          const cites = [...new Set((group.match(/[PR]\d+/gi) ?? []).map(cite).filter(Boolean))]
          return cites.length > 0 ? ` (${keep(cites.join('; '))})` : ''
        })
        .replace(RUN_RANGE, 'our runs')
        // A label in the prose: "as shown in P3".
        .replace(ALONE, (m, label: string) => {
          if (label.startsWith('R')) return 'our experiment'
          const c = cite(label)
          return c ? keep(c) : m
        })
        .replace(/\s+([,.;:)])/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim()
      return {
        text: out,
        restore: (checked) => checked.replace(HELD, (key) => held.get(key) ?? ''),
      }
    },
  }
}
