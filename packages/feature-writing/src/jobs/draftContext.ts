import type {
  EvidenceCell,
  JobContext,
  Paper,
  Passage,
  PassageId,
  Proof,
  ProofId,
  ResearchBrief,
  Run,
  RunId,
} from '@libre/contracts'
import { assembleContext, describeSummary, limitNote, summarize } from '@libre/core'
import { shortCite } from '../cite'

/**
 * The whole context in characters, about 4,500 tokens. Free tiers often allow 8,000 tokens a
 * minute, prompt and answer together, so a larger prompt fails before the model reads it.
 */
const BUDGET = 18_000
/** The table's part of it. The rest is for the passages, which a long table would push out. */
const TABLE_BUDGET = 6_000
/** The passages get at least this much, also when the runs alone go over the budget. */
const PASSAGES_FLOOR = 9_000
/** The scripts of our own experiment, in a section on the method. The table gives way for them. */
const SCRIPTS_BUDGET = 7_500
const TABLE_BESIDE_SCRIPTS = 2_000
const ON_METHOD = /method|experiment|approach|setup|implementation/i
const VALUE_CHARS = 140
const STATEMENT_CHARS = 1_200
/** Nearly every passage fits whole: an abstract states its finding last. */
const PASSAGE_CHARS = 3_000

/** P3 is a passage, R1 a run and PF2 a theorem with a machine-checked proof. */
const GROUP = /\s*[[(]\s*(?:PF|[PR])\d+(?:\s*[,;]\s*(?:PF|[PR])\d+)*\s*[\])]/gi
const LABEL = /(?:PF|[PR])\d+/gi
/** A label on its own, not part of a name such as "CroSearch-R1" or "P100-GPU". */
const ALONE = /(?<![\w-])((?:PF|[PR])\d+)(?![\w-])/g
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
  proof(cited: string): ProofId | undefined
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

/** "López" and "Lopez" are one author. */
const fold = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** "Wang 2026" or "Wang et al. 2026" as a part of a sentence, not in brackets. */
const NAME_YEAR = /(\p{Lu}[\p{L}'’-]+)( et al\.?)? ((?:19|20)\d{2})(?![\d);,\]])/gu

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
 * A long table is cut to the papers whose passages matter most here, so the model always reads
 * source text and not only the short values of the table.
 */
export async function draftContext(
  ctx: Pick<JobContext, 'ports' | 'signal'>,
  opts: {
    /** The section that is written. A section on the method also gets the scripts that ran. */
    section?: string
    brief?: ResearchBrief
    evidence: EvidenceCell[]
    runs: Run[]
    /** Theorems with a machine-checked proof. Leave the others out: the paper may not use them. */
    proofs?: Proof[]
    /** Passages in the order they matter: the gap's, the best matches, then the table's. */
    passages: Passage[]
  },
): Promise<DraftContext> {
  const passages = labeller<PassageId>('P')
  const runs = labeller<RunId>('R')
  const proofs = labeller<ProofId>('PF')

  // A tuning run only chose a condition's settings. Reporting it as a result would be cherry-picking.
  const reported = opts.runs.filter((r) => r.purpose !== 'tuning')
  // How our own experiments were set up, once each, the newest first. The scripts only where the
  // method is written: they are long, and other sections need the sources more.
  const setups = [...new Map(reported.map((r) => [r.setupId, r.setup])).values()]
    .filter((s) => s !== undefined)
    .reverse()
  const scripts = ON_METHOD.test(opts.section ?? '') ? (setups[0]?.scripts ?? '') : ''
  const tableBudget = scripts ? TABLE_BESIDE_SCRIPTS : TABLE_BUDGET
  const setupText =
    setups.length === 0
      ? ''
      : `### How our own experiment was set up\nDescribe our method only from here, not from the setup of another paper, and cite our runs for it.\n${setups.map((s) => cut(s.summary, 1_500)).join('\n\n')}${scripts ? `\n\nThe scripts that ran. A value set when LR_TRIAL is "1" was only used in a short test.\n${cut(scripts, SCRIPTS_BUDGET)}` : ''}`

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
  // The papers in the order of their passages, then the others in the order of the table.
  const nearest = [
    ...new Set([...opts.passages.map((p) => p.paperId as string), ...byPaper.keys()]),
  ].filter((id) => byPaper.has(id))
  const lines: string[] = []
  let tableSize = 0
  for (const paperId of nearest) {
    ctx.signal.throwIfAborted()
    const cells = byPaper.get(paperId) ?? []
    const paper = await getPaper(paperId as Passage['paperId'])
    const name = paper ? `${cut(paper.title, 80)} (${paper.year})` : paperId
    const row = (label: (id: PassageId) => string) =>
      `- ${name}: ${cells.map((c) => `${c.column}: ${cut(c.value, VALUE_CHARS)} [${label(c.passageId)}]`).join('; ')}`
    // Measured without giving labels: a label must stand for something the model was shown.
    tableSize += row(() => 'P000').length + 1
    if (lines.length > 0 && tableSize > tableBudget) break
    if (paper) for (const c of cells) citeOf.set(c.passageId, shortCite(paper))
    lines.push(row(passages.label))
  }
  const left = nearest.length - lines.length
  if (left > 0) lines.push(`${left} more papers are in the table but not shown here.`)

  const runLines = reported.map((r) => {
    // Each metric with its spread over the seeds, so the drafter cannot report a mean as exact.
    const metrics = Object.entries(r.metrics)
      .map(([k, v]) => `${k}=${describeSummary(summarize(r.samples?.[k] ?? [v]))}`)
      .join(', ')
    const limit = limitNote(r.samples)
    const verdict = `${limit ? `; ${limit}` : ''}${r.verdict ? `; ${cut(r.verdict, 900)}` : ''}`
    return r.condition
      ? `- [${runs.label(r.id)}] condition "${r.condition}"; ${metrics}${verdict}`
      : `- [${runs.label(r.id)}] ${r.kept ? 'kept' : 'discarded'}; ${metrics}${verdict}; change: ${cut(r.methodDiff, 200)}`
  })
  const compared = reported.some((r) => r.condition)
  const tested = reported.some((r) => Object.keys(r.metrics).some((k) => k.startsWith('test_')))
  const compareNote = compared
    ? 'The runs with a condition are a controlled comparison: the same data and seeds, and the same number of settings tuned for each condition. Report the tested difference with its interval. When it is within the spread, say that no difference was found.\n'
    : ''
  const runNote =
    reported.length === 0
      ? ''
      : tested
        ? 'Metrics that start with "test_" were measured on held-out data, once the method was chosen. Report these as the result. The other metrics were used to choose the method: call them validation scores.\n'
        : 'These runs have no held-out test. Their scores were also used to choose the method, so say that they may be too good.\n'
  const theorems = (opts.proofs ?? []).map(
    (p) => `- [${proofs.label(p.id)}] ${p.theorem}:\n${cut(p.statement, STATEMENT_CHARS)}`,
  )
  const inputs = [
    `### Evidence table\n${lines.join('\n') || 'Empty.'}`,
    `### Experiment runs\n${compareNote}${runNote}${runLines.join('\n') || 'None.'}`,
    ...(setupText ? [setupText] : []),
    ...(theorems.length > 0
      ? [
          `### Machine-checked theorems\nLean's kernel accepted a proof of each of these. State one in plain English with every condition it has, and never as more general than it is.\n${theorems.join('\n')}`,
        ]
      : []),
  ].join('\n\n')

  let size = assembleContext({ brief: opts.brief, inputs }).length
  const budget = Math.max(BUDGET, size + PASSAGES_FLOOR)
  const shown: Passage[] = []
  for (const p of opts.passages) {
    const paper = await getPaper(p.paperId)
    if (paper) citeOf.set(p.id, shortCite(paper))
    const text = `${paper ? `(from ${shortCite(paper)}) ` : ''}${cut(p.text, PASSAGE_CHARS)}`
    if (size + text.length + 12 > budget) continue
    size += text.length + 12
    shown.push({ ...p, id: passages.label(p.id) as PassageId, text })
  }
  const cite = (label: string) => {
    const id = passages.resolve(label)
    return id ? citeOf.get(id) : undefined
  }

  return {
    text: assembleContext({ brief: opts.brief, inputs, passages: shown }),
    passage: passages.resolve,
    run: runs.resolve,
    proof: proofs.resolve,
    citedIn: (text) => [
      ...new Set([
        ...(text.match(GROUP) ?? []).flatMap((g) => g.match(LABEL) ?? []),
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
      // The papers it was shown, as name and year. "Wang 2026" could be any number to the check.
      const known = new Set(
        [...citeOf.values()].map((c) => fold(c.replace(/ et al\. (\d{4})$/, ' $1'))),
      )
      const out = text
        .replace(NAME_YEAR, (m, name: string, others: string | undefined, year: string) =>
          known.has(fold(`${name} ${year}`)) ? `${name}${others ?? ''} (${year})` : m,
        )
        // A group of labels in brackets: "[P3, R1]" or "(P1; P2)".
        .replace(GROUP, (group: string) => {
          // A claim carries its sources itself, and the export prints them as a citation.
          if (opts?.claim) return ''
          const cites = [...new Set((group.match(LABEL) ?? []).map(cite).filter(Boolean))]
          return cites.length > 0 ? ` (${keep(cites.join('; '))})` : ''
        })
        .replace(RUN_RANGE, 'our runs')
        // A label in the prose: "as shown in P3".
        .replace(ALONE, (m, label: string) => {
          if (label.startsWith('R')) return 'our experiment'
          if (label.startsWith('PF')) return 'our theorem'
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
