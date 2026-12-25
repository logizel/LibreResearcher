import {
  type AuditEntry,
  type ModelRef,
  type Ports,
  type SearchLogEntry,
  SOURCE_LABELS,
} from '@libre/contracts'
import { coreProject, listAudit } from '@libre/core'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { claimKey, proseKeys } from './checks/prose'
import { loadManuscript, loadVenue, sameTitle } from './db/manuscript'
import { writeSection } from './db/sections'
import { loadAccepted } from './db/signoffs'
import { aiTextCount, docText } from './doc'
import { GENERATED_SECTIONS } from './venues'

// The search methodology and the AI-use statement are written by the app from its own records
// (the search log, the papers and the audit log), never by a model. So they only say what happened.

export interface MethodologyFacts {
  searchLog: SearchLogEntry[]
  papers: number
  included: number
  excluded: number
  evidence: {
    cells: number
    /** Cells whose passage is the paper's abstract, not its full text. */
    abstractOnly: number
  }
  yearFrom?: number
  yearTo?: number
  /** Papers found through the references and citations of other papers. */
  citationsFollowed: boolean
  /** What the screening agent did, or null when no model screened. */
  screening: ScreeningFacts | null
}

export interface ScreeningFacts {
  models: string[]
  /** The model was given the approved questions and criteria. */
  criteria: boolean
  /** Suggestions in the approvals the researcher answered. */
  reviewed: number
  /** How many of them the researcher changed. Null when an older screening did not record it. */
  changed: number | null
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The screening, from the audit log. */
export function screeningFacts(audit: AuditEntry[]): ScreeningFacts | null {
  const runs = audit.filter((e) => e.action === 'screening.generated')
  if (runs.length === 0) return null
  const detail = (e: AuditEntry) => (e.detail ?? {}) as Record<string, unknown>
  const approved = audit.filter((e) => e.action === 'screening.approved').map(detail)
  const sum = (key: string) => approved.reduce((n, d) => n + (Number(d[key]) || 0), 0)
  return {
    models: [...new Set(runs.flatMap((e) => (e.model ? [modelName(e.model)] : [])))].sort(),
    criteria: runs.every((e) => detail(e).criteria === true),
    reviewed: sum('decisions'),
    changed: approved.every((d) => typeof d.changed === 'number') ? sum('changed') : null,
  }
}

function screeningText(s: ScreeningFacts): string {
  const model = s.models.length > 0 ? ` (${list(s.models)})` : ''
  const basis = s.criteria ? ', based on the review questions and criteria' : ''
  const review =
    s.reviewed > 0
      ? `; the authors reviewed ${count(s.reviewed, 'suggestion')}${s.changed === null ? '' : ` and changed ${s.changed}`}`
      : ''
  return `An AI model${model} suggested a decision for each paper${basis}${review}.`
}

const day = (ts: number) => new Date(ts).toISOString().slice(0, 10)
const list = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

/** "Search methodology", from the search log and the screening counts. */
export function methodologyText(f: MethodologyFacts): string {
  if (f.searchLog.length === 0) return 'No literature search has been run in this project yet.'
  // A source that failed was not searched: it must not appear as searched, or as "0 records".
  const answered = f.searchLog.filter((e) => !e.error)
  if (answered.length === 0)
    return 'Every literature search in this project failed, so none is reported.'
  const sources = [...new Set(answered.map((e) => SOURCE_LABELS[e.source]))]
  const failedOnly = [
    ...new Set(
      f.searchLog
        .filter((e) => e.error && !answered.some((a) => a.source === e.source))
        .map((e) => SOURCE_LABELS[e.source]),
    ),
  ]
  // A source that answered some searches and failed others was searched only in part.
  const failedSome = f.searchLog.filter(
    (e) => e.error && answered.some((a) => a.source === e.source),
  )
  const partly = [...new Set(failedSome.map((e) => SOURCE_LABELS[e.source]))]
  const queries = new Set(answered.map((e) => e.query.toLowerCase()))
  const records = answered.reduce((sum, e) => sum + e.resultCount, 0)
  const first = day(Math.min(...answered.map((e) => e.ts)))
  const last = day(Math.max(...answered.map((e) => e.ts)))
  const years =
    f.yearFrom !== undefined && f.yearTo !== undefined
      ? `, limited to papers published from ${f.yearFrom} to ${f.yearTo}`
      : ''
  const when = first === last ? `on ${first}` : `between ${first} and ${last}`
  return [
    `We searched ${list(sources)} ${when} with ${queries.size} distinct queries${years}.`,
    ...(failedOnly.length > 0
      ? [
          `${list(failedOnly)} could not be searched at the time, so ${failedOnly.length === 1 ? 'it is' : 'they are'} not included.`,
        ]
      : []),
    ...(partly.length > 0
      ? [
          `${failedSome.length} of the searches of ${list(partly)} failed (refused or rate limited) and are not counted.`,
        ]
      : []),
    `The searches returned ${records} records. After merging duplicates by DOI, arXiv or PubMed id, and then by title, year and first author, ${f.papers} papers remained.`,
    ...(f.citationsFollowed
      ? ['We also followed the references and citing papers of the strongest results.']
      : []),
    ...(f.screening ? [screeningText(f.screening)] : []),
    `Screening included ${f.included} papers and excluded ${f.excluded}.`,
    `The evidence table holds ${count(f.evidence.cells, 'confirmed cell')} (method, dataset, metric and result), each linked to the passage it comes from.`,
    ...(f.evidence.abstractOnly > 0
      ? [
          `${f.evidence.abstractOnly} of them rest on the abstract only, as the full text was not read.`,
        ]
      : []),
  ].join(' ')
}

/** What each audit action says the AI did, in words. */
const TASKS: { prefix: string; task: string }[] = [
  { prefix: 'plan.generated', task: 'drafting the research brief and the search queries' },
  {
    prefix: 'screening.generated',
    task: 'suggesting screening decisions and extracting the evidence table',
  },
  { prefix: 'evidence.generated', task: 'extracting the evidence table' },
  { prefix: 'gaps.', task: 'proposing and reviewing research gaps' },
  { prefix: 'debate.', task: 'arguing for and against the research gaps' },
  { prefix: 'experiment.setup.proposed', task: 'proposing the experiment setup' },
  { prefix: 'experiment.run', task: 'proposing changes to the method in experiments' },
  { prefix: 'proof.statement.proposed', task: 'writing theorems in Lean' },
  { prefix: 'proof.attempt', task: 'searching for formal proofs' },
  { prefix: 'draft.section', task: 'drafting sections of the text' },
  { prefix: 'review.', task: 'writing mock peer reviews of the draft' },
  { prefix: 'chat.answered', task: 'answering questions about the collected papers' },
]

const APPROVED: Record<string, string> = {
  plan: 'the research plan',
  screened_papers: 'the screening decisions',
  chosen_gap: 'the research gap',
  experiment_setup: 'the experiment setup',
  theorem: 'the formal statements of the theorems',
}

const modelName = (m: ModelRef) => m.modelId

export interface AiUseFacts {
  audit: AuditEntry[]
  /** Claims that both checker models confirmed, with the quote and number checks passed. */
  supported: number
  /** Theorems the paper cites. Lean's kernel accepted a proof of each. None when left out. */
  theorems?: number
  /** What the authors accepted themselves in the final checks, and that is still in the text. */
  accepted: { claim: number; prose: number }
  /** Pieces of AI-drafted text that nobody has accepted yet. */
  aiTextLeft: number
}

/**
 * "AI-use statement", from the audit log and the state of the manuscript: which models did what,
 * what was checked, and what the authors did. It says nothing that the records do not show.
 */
export function aiStatementText(f: AiUseFacts): string {
  const tasks = new Map<string, Set<string>>()
  for (const e of f.audit) {
    if (e.actor !== 'agent') continue
    const task = TASKS.find((t) => e.action.startsWith(t.prefix))?.task
    if (!task) continue
    const models = tasks.get(task) ?? new Set<string>()
    if (e.model) models.add(modelName(e.model))
    tasks.set(task, models)
  }
  const checked = f.supported + f.accepted.claim > 0
  if (tasks.size === 0 && !checked) return 'No AI model was used for this paper.'

  const uses = [...tasks.entries()].map(([task, models]) =>
    models.size ? `${task} (${list([...models].sort())})` : task,
  )
  if (checked) uses.push('checking claims against their sources')
  const approvedKinds = new Set(
    f.audit
      .filter((e) => e.actor === 'researcher' && /^approval\.(approved|edited)$/.test(e.action))
      .map((e) => (e.detail as { kind?: string } | null)?.kind ?? '')
      .filter((k) => k in APPROVED),
  )
  const approved = [...approvedKinds].map((k) => APPROVED[k] as string)
  const drafted = f.audit.some((e) => e.actor === 'agent' && e.action === 'draft.section')
  const parts = [
    `The authors used AI models through LibreResearcher, an open-source research tool, for ${list(uses)}.`,
    'Papers were processed on the authors’ own computer, and excerpts of them were sent to the model providers the authors chose.',
  ]
  if (f.supported > 0) {
    parts.push(
      `Two AI models of different families checked ${count(f.supported, 'claim')} against the cited passages and experiment runs and confirmed ${f.supported === 1 ? 'it' : 'them'}. In ${f.supported === 1 ? 'that claim' : 'those claims'}, every quotation matches its source word for word and every number was traced to a cited passage or run.`,
    )
  }
  if (f.theorems) {
    parts.push(
      `The paper states ${count(f.theorems, 'theorem')} with a formal proof. The kernel of the Lean proof assistant, not an AI model, checked ${f.theorems === 1 ? 'the proof' : 'each proof'}; the AI models only judged whether the text says what the formal statement says.`,
    )
  }
  if (f.accepted.claim > 0) {
    parts.push(
      `For ${count(f.accepted.claim, 'claim')} the two models did not both confirm the source; the authors checked ${f.accepted.claim === 1 ? 'it' : 'them'} themselves.`,
    )
  }
  if (f.accepted.prose > 0) {
    parts.push(
      `The authors accepted ${count(f.accepted.prose, 'statement')} without a citation as their own.`,
    )
  }
  const did = [
    ...(approved.length > 0 ? [`reviewed and approved ${list(approved)}`] : []),
    ...(drafted && f.aiTextLeft === 0 ? ['accepted or rewrote all AI-drafted text'] : []),
    'take full responsibility for the content',
  ]
  parts.push(`The authors ${list(did)}.`)
  return parts.join(' ')
}

function paragraphs(text: string) {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}

/**
 * Writes the "Search methodology" and "AI-use statement" sections from the records, as new
 * versions only when their text changed. Returns the two texts.
 */
export async function writeStatements(ctx: {
  db: BetterSQLite3Database
  ports: Ports
}): Promise<{ methodology: string; aiStatement: string }> {
  const project = ctx.db.select().from(coreProject).get()
  const audit = listAudit(ctx.db)
  const [all, included, excluded, evidence, searchLog] = await Promise.all([
    ctx.ports.papers.listPapers(),
    ctx.ports.papers.listPapers({ included: true }),
    ctx.ports.papers.listPapers({ included: false }),
    ctx.ports.evidence.getConfirmedTable(),
    ctx.ports.papers.listSearchLog?.() ?? Promise.resolve([]),
  ])
  let abstractOnly = 0
  for (const cell of evidence) {
    // Page 0 is the abstract from the search source. Pages of a PDF start at 1.
    if ((await ctx.ports.passages.getPassage(cell.passageId))?.page === 0) abstractOnly++
  }
  const methodology = methodologyText({
    searchLog,
    papers: all.length,
    included: included.length,
    excluded: excluded.length,
    evidence: { cells: evidence.length, abstractOnly },
    yearFrom: project?.yearFrom,
    yearTo: project?.yearTo,
    citationsFollowed: audit.some(
      (e) =>
        e.action === 'research.done' &&
        Number((e.detail as { citations?: unknown } | null)?.citations) > 0,
    ),
    // Which models screened is part of the AI-use statement. When the author gives that to the venue
    // outside the paper, the paper does not repeat it.
    screening:
      loadVenue(ctx.db).profile.aiStatementInPaper === false ? null : screeningFacts(audit),
  })
  const manuscript = loadManuscript(ctx.db)
  const own = manuscript.filter((s) => !GENERATED_SECTIONS.some((g) => sameTitle(g, s.title)))
  const accepted = loadAccepted(ctx.db)
  const aiStatement = aiStatementText({
    audit,
    supported: own.flatMap((s) => s.claims).filter((c) => c.status === 'supported').length,
    theorems: new Set(own.flatMap((s) => s.claims).flatMap((c) => c.proofIds ?? [])).size,
    accepted: {
      claim: own
        .flatMap((s) => s.claims)
        .filter((c) => c.status === 'unsure' && accepted.has(claimKey(c))).length,
      prose: own.flatMap((s) => proseKeys(s)).filter((key) => accepted.has(key)).length,
    },
    aiTextLeft: own.reduce((n, s) => n + aiTextCount(s.doc), 0),
  })

  const maxOrder = Math.max(0, ...manuscript.map((s) => s.order))
  for (const [i, [title, text]] of (
    [
      ['Search methodology', methodology],
      ['AI-use statement', aiStatement],
    ] as const
  ).entries()) {
    const current = manuscript.find((s) => sameTitle(s.title, title))
    if (current && docText(current.doc).trim() === text) continue
    writeSection(ctx.db, {
      sectionId: current?.id,
      title,
      order: current?.order ?? maxOrder + 1 + i,
      doc: paragraphs(text),
      claims: [],
    })
  }
  return { methodology, aiStatement }
}
