import {
  type AuditEntry,
  type ModelRef,
  type Ports,
  type SearchLogEntry,
  SOURCE_LABELS,
} from '@libre/contracts'
import { coreProject, listAudit } from '@libre/core'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { loadManuscript, sameTitle } from './db/manuscript'
import { writeSection } from './db/sections'
import { docText } from './doc'

// The search methodology and the AI-use statement are written by the app from its own records
// (the search log, the papers and the audit log), never by a model. So they only say what happened.

export interface MethodologyFacts {
  searchLog: SearchLogEntry[]
  papers: number
  included: number
  excluded: number
  evidenceCells: number
  yearFrom?: number
  yearTo?: number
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
    'We also followed the references and citing papers of the strongest results through Semantic Scholar and OpenAlex, without the year limit.',
    `Screening included ${f.included} papers and excluded ${f.excluded}.`,
    `The evidence table holds ${f.evidenceCells} confirmed cells (method, dataset, metric and result), each linked to the passage it comes from.`,
  ].join(' ')
}

/** What each audit action says the AI did, in words. */
const TASKS: { prefix: string; task: string }[] = [
  { prefix: 'plan.generated', task: 'drafting the research brief and the search queries' },
  {
    prefix: 'screening.generated',
    task: 'suggesting screening decisions and extracting the evidence table',
  },
  { prefix: 'gaps.', task: 'proposing and reviewing research gaps' },
  { prefix: 'debate.', task: 'arguing for and against the research gaps' },
  { prefix: 'experiment.setup.proposed', task: 'proposing the experiment setup' },
  { prefix: 'experiment.run', task: 'proposing changes to the method in experiments' },
  { prefix: 'draft.section', task: 'drafting sections of the text' },
  { prefix: 'review.', task: 'writing mock peer reviews of the draft' },
  { prefix: 'chat.answered', task: 'answering questions about the collected papers' },
]

const APPROVED: Record<string, string> = {
  plan: 'the research plan',
  screened_papers: 'the screening decisions',
  chosen_gap: 'the research gap',
  experiment_setup: 'the experiment setup',
}

const modelName = (m: ModelRef) => m.modelId

/** "AI-use statement", from the audit log: which models did what, and what the researcher approved. */
export function aiStatementText(audit: AuditEntry[], checkedClaims: number): string {
  const tasks = new Map<string, Set<string>>()
  for (const e of audit) {
    if (e.actor !== 'agent') continue
    const task = TASKS.find((t) => e.action.startsWith(t.prefix))?.task
    if (!task) continue
    const models = tasks.get(task) ?? new Set<string>()
    if (e.model) models.add(modelName(e.model))
    tasks.set(task, models)
  }
  if (tasks.size === 0 && checkedClaims === 0) {
    return 'No AI model was used for this paper.'
  }
  const uses = [...tasks.entries()].map(([task, models]) =>
    models.size ? `${task} (${list([...models].sort())})` : task,
  )
  const approvedKinds = new Set(
    audit
      .filter((e) => e.actor === 'researcher' && /^approval\.(approved|edited)$/.test(e.action))
      .map((e) => (e.detail as { kind?: string } | null)?.kind ?? '')
      .filter((k) => k in APPROVED),
  )
  const approved = [...approvedKinds].map((k) => APPROVED[k] as string)
  const parts = [
    `The authors used AI models through LibreResearcher, an open-source research tool, for ${list(uses)}.`,
    'Model calls went to the providers the authors chose; papers were processed on the authors’ own computer.',
  ]
  if (checkedClaims > 0) {
    parts.push(
      `Every claim in the text cites a passage of a collected paper or an experiment run. ${checkedClaims} claims were checked by two AI models of different families against their sources, quotes were matched to their source word for word, and every number was traced to a passage or a run.`,
    )
  }
  parts.push(
    approved.length
      ? `The authors reviewed and approved ${list(approved)}, accepted or rewrote all AI-drafted text, and take full responsibility for the content.`
      : 'The authors accepted or rewrote all AI-drafted text and take full responsibility for the content.',
  )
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
  const [all, included, excluded, evidence, searchLog] = await Promise.all([
    ctx.ports.papers.listPapers(),
    ctx.ports.papers.listPapers({ included: true }),
    ctx.ports.papers.listPapers({ included: false }),
    ctx.ports.evidence.getConfirmedTable(),
    ctx.ports.papers.listSearchLog?.() ?? Promise.resolve([]),
  ])
  const methodology = methodologyText({
    searchLog,
    papers: all.length,
    included: included.length,
    excluded: excluded.length,
    evidenceCells: evidence.length,
    yearFrom: project?.yearFrom,
    yearTo: project?.yearTo,
  })
  const manuscript = loadManuscript(ctx.db)
  const checked = manuscript.flatMap((s) => s.claims).filter((c) => c.status !== 'unchecked').length
  const aiStatement = aiStatementText(listAudit(ctx.db), checked)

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
