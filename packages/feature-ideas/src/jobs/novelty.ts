import type {
  Gap,
  JobContext,
  Paper,
  PaperId,
  Passage,
  PassageId,
  SourceId,
} from '@libre/contracts'
import { cosine, describeModelError, quoteIsIn, retryOnBadShape } from '@libre/core'
import { generateText, type LanguageModel, Output } from 'ai'
import {
  NoveltyAnswerSchema,
  NoveltyQueriesSchema,
  noveltyJudgePrompt,
  noveltyQueriesPrompt,
} from '../agents/prompts'
import { shortCite } from '../cite'
import type { Novelty, NoveltyMatch } from '../types'

// Has somebody already done this? The check reads the researcher's own library first, then searches
// the sources with a few short queries. It never turns a failed search into "nobody did this": when
// it could not look, it says so.

const MAX_QUERIES = 5
const MAX_WORDS = 8
/** Library passages and online papers shown to the model that compares them with the gap. */
const LIBRARY_SHOWN = 14
const ONLINE_SHOWN = 12
/**
 * The closest papers of the library are searched once more, each for the question itself. The papers
 * the gap cites come first: a gap often says that a paper "does not report" what its evidence cell
 * only left out.
 */
const CLOSEST = 6
const MORE_PER_PAPER = 3
/** Nearly every passage and abstract fits whole: the words that answer a gap may be the last ones. */
const TEXT_CHARS = 2000
/** Papers less like the question than this (cosine) are about something else. */
const MIN_LIKENESS = 0.3

const STOP = new Set(
  `a an and any are as at be been but by can did do does each for from had has have how if in into is
  it its known more most no nobody none not of on only or other our paper papers show shows study
  studies such table tested tests than that the their there these they this those to tried under used
  uses using was were what when where whether which while who why with without would yet evidence
  reported report reports happens happen required require requires one two apply applies applied`.split(
    /\s+/,
  ),
)

/** Short searches made from the gap's own words, for a model that writes none. */
export function fallbackQueries(description: string): string[] {
  const words = [
    ...new Set(
      (description.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]+/gu) ?? []).filter(
        (w) => !STOP.has(w),
      ),
    ),
  ]
  return [words.slice(0, 4), [words[0], ...words.slice(4, 7)]]
    .map((q) => q.filter(Boolean).join(' '))
    .filter((q, i, all) => q !== '' && all.indexOf(q) === i)
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

type Ctx = Pick<JobContext, 'ports' | 'signal' | 'step'>

/** The question a study of the gap would answer, and short searches for a paper that answered it. */
async function planSearch(ctx: Ctx, model: LanguageModel, gap: Pick<Gap, 'kind' | 'description'>) {
  try {
    const { output } = await retryOnBadShape(
      () =>
        generateText({
          model,
          prompt: noveltyQueriesPrompt(gap),
          output: Output.object({ schema: NoveltyQueriesSchema }),
          abortSignal: ctx.signal,
        }),
      { signal: ctx.signal },
    )
    const queries = [
      ...new Set(
        output.queries
          .map((q) => q.replace(/["“”]/g, '').trim().split(/\s+/).slice(0, MAX_WORDS).join(' '))
          .filter(Boolean),
      ),
    ].slice(0, MAX_QUERIES)
    if (queries.length > 0) return { question: output.question?.trim() || null, queries }
  } catch {
    ctx.signal.throwIfAborted()
  } finally {
    ctx.step()
  }
  return { question: null, queries: fallbackQueries(gap.description) }
}

/**
 * The library passages that best answer the question (the first text), from it and every query, and
 * more from the papers the gap cites and those that came closest.
 */
async function searchOwnLibrary(ctx: Ctx, texts: string[], cited: PaperId[]): Promise<Passage[]> {
  const best = new Map<PassageId, { passage: Passage; score: number; rank: number }>()
  for (const text of texts) {
    ctx.signal.throwIfAborted()
    const hits = await ctx.ports.passages.searchPassages({ text, limit: 8 })
    for (const [rank, hit] of hits.entries()) {
      const seen = best.get(hit.passage.id)
      if (!seen || rank < seen.rank) best.set(hit.passage.id, { ...hit, rank })
    }
  }
  const shown = [...best.values()]
    .sort((a, b) => a.rank - b.rank || b.score - a.score)
    .slice(0, LIBRARY_SHOWN)
    .map((b) => b.passage)

  const papers = [...new Set([...cited, ...shown.map((p) => p.paperId)])]
  const more: Passage[] = []
  const question = texts[0]
  for (const paperId of question ? papers.slice(0, CLOSEST) : []) {
    ctx.signal.throwIfAborted()
    const hits = await ctx.ports.passages.searchPassages({
      text: question as string,
      limit: 8,
      paperIds: [paperId],
    })
    more.push(
      ...hits
        .map((h) => h.passage)
        .filter((p) => !shown.some((s) => s.id === p.id))
        .slice(0, MORE_PER_PAPER),
    )
  }
  // The passages of one paper stand together, so the model can judge the paper as a whole.
  return papers.flatMap((id) => [...shown, ...more].filter((p) => p.paperId === id))
}

async function searchOnline(ctx: Ctx, queries: string[]) {
  const papers = new Map<string, Paper>()
  const searched = new Set<SourceId | 'the sources'>()
  const failed = new Map<string, { source: string; message: string }>()
  for (const text of queries) {
    ctx.signal.throwIfAborted()
    try {
      const { search } = ctx.ports
      if (search.searchReport) {
        const report = await search.searchReport({ text, limit: 10, signal: ctx.signal })
        for (const p of report.papers) papers.set(p.id, p)
        for (const s of report.searched) searched.add(s)
        for (const f of report.failed) if (!failed.has(f.source)) failed.set(f.source, f)
      } else {
        for (const p of await search.searchPapers({ text, limit: 10 })) papers.set(p.id, p)
        searched.add('the sources')
      }
    } catch (e) {
      ctx.signal.throwIfAborted()
      failed.set('search', {
        source: 'search',
        message: e instanceof Error ? e.message.slice(0, 200) : 'The search failed',
      })
    }
  }
  return {
    papers: [...papers.values()],
    searched: [...searched],
    // A source that answered at least one query was searched.
    failed: [...failed.values()].filter((f) => !searched.has(f.source as SourceId)),
  }
}

/** The papers that are about the question, most alike first. */
async function onSubject(ctx: Ctx, question: string, papers: Paper[]): Promise<Paper[]> {
  if (papers.length === 0) return []
  try {
    const [q, ...rest] = await ctx.ports.embed.embed([
      question,
      ...papers.map((p) => `${p.title}. ${(p.abstract ?? '').slice(0, 1000)}`),
    ])
    if (!q) return papers
    return papers
      .map((p, i) => ({ p, like: cosine(q, rest[i] ?? new Float32Array()) }))
      .filter((x) => x.like >= MIN_LIKENESS)
      .sort((a, b) => b.like - a.like)
      .map((x) => x.p)
  } catch {
    ctx.signal.throwIfAborted()
    return papers
  }
}

interface Source {
  label: string
  /** The line the model reads. */
  line: string
  text: string
  paper: Paper | null
  passage?: Passage
}
type Found = NoveltyMatch & { quoted: boolean }

/** Asks the model which of the sources already did what the gap calls missing. */
async function compare(
  ctx: Ctx,
  model: LanguageModel,
  gap: Pick<Gap, 'kind' | 'description'>,
  question: string | null,
  sources: Source[],
): Promise<{ found: Found[]; failure?: string }> {
  if (sources.length === 0) return { found: [] }
  const byLabel = new Map(sources.map((s) => [s.label, s]))
  try {
    const { output } = await retryOnBadShape(
      () =>
        generateText({
          model,
          prompt: noveltyJudgePrompt(
            gap,
            question,
            sources.map((s) => s.line),
          ),
          output: Output.object({ schema: NoveltyAnswerSchema }),
          abortSignal: ctx.signal,
        }),
      { signal: ctx.signal },
    )
    const found: Found[] = []
    for (const a of output.matches) {
      const source = byLabel.get(a.source.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase())
      const level = a.answers.trim().toLowerCase()
      const answersIt = level.startsWith('ful') || level.startsWith('yes')
      if (!source || (!answersIt && !level.startsWith('part'))) continue
      const quote = a.quote?.trim() ?? ''
      // The model sometimes names one passage of a paper and quotes another.
      const holder = quoteIsIn(quote, source.text)
        ? source
        : sources.find(
            (s) => s.paper && s.paper.id === source.paper?.id && quoteIsIn(quote, s.text),
          )
      const passage = (holder ?? source).passage
      found.push({
        title: source.paper?.title ?? 'A paper of the library',
        cite: source.paper ? shortCite(source.paper) : null,
        where: passage ? 'library' : 'online',
        ...(passage ? { passageId: passage.id } : {}),
        answers: answersIt ? 'fully' : 'partly',
        quote,
        why: a.why?.trim() ?? '',
        quoted: holder !== undefined,
      })
    }
    return { found }
  } catch (e) {
    ctx.signal.throwIfAborted()
    return {
      found: [],
      failure: describeModelError(e) ?? (e instanceof Error ? e.message.slice(0, 300) : String(e)),
    }
  } finally {
    ctx.step()
  }
}

/** The papers behind the passages a gap cites. */
async function citedPapers(ctx: Ctx, evidence: PassageId[]): Promise<PaperId[]> {
  const passages = await Promise.all(evidence.map((id) => ctx.ports.passages.getPassage(id)))
  return [...new Set(passages.flatMap((p) => (p ? [p.paperId] : [])))]
}

/** Compares a gap with the researcher's library and with papers found by searching again. */
export async function checkNovelty(
  ctx: Ctx,
  model: LanguageModel,
  gap: Pick<Gap, 'kind' | 'description'> & Partial<Pick<Gap, 'evidence'>>,
): Promise<Novelty> {
  const { question, queries } = await planSearch(ctx, model, gap)
  let library: Passage[] = []
  let libraryFailed = false
  try {
    const cited = await citedPapers(ctx, gap.evidence ?? [])
    library = await searchOwnLibrary(ctx, [...(question ? [question] : []), ...queries], cited)
  } catch {
    ctx.signal.throwIfAborted()
    libraryFailed = true
  }
  const online = await searchOnline(ctx, queries)
  const related = await onSubject(ctx, question ?? queries.join('. '), online.papers)
  const shownOnline = related.slice(0, ONLINE_SHOWN)

  const result = (
    verdict: Novelty['verdict'],
    summary: string,
    matches: NoveltyMatch[] = [],
  ): Novelty => ({
    verdict,
    summary,
    question,
    queries,
    library: library.length,
    online: { papers: related.length, searched: online.searched, failed: online.failed },
    matches,
  })
  const failures =
    online.failed.length > 0
      ? ` These sources did not answer: ${online.failed.map((f) => f.source).join(', ')}.`
      : ''

  if (library.length === 0 && shownOnline.length === 0) {
    return result(
      'not_checked',
      online.searched.length === 0
        ? `Not checked: no source answered the search.${failures} This says nothing about whether the work is new.`
        : `Not checked: the searches found no paper about this subject, so there was nothing to compare with.${failures}`,
    )
  }

  // Each source under a short label, so the model names it and the app looks up the real paper.
  const own: Source[] = []
  for (const [i, passage] of library.entries()) {
    const paper = await ctx.ports.papers.getPaper(passage.paperId)
    const label = `L${i + 1}`
    const from = paper
      ? `"${paper.title}" (${paper.year}), page ${passage.page}`
      : 'A paper of the library'
    const line = `[${label}] ${from}: ${passage.text.slice(0, TEXT_CHARS)}`
    own.push({ label, line, text: passage.text, paper, passage })
  }
  const web = shownOnline.map((paper, i): Source => {
    const label = `W${i + 1}`
    const about = (paper.abstract ?? 'No abstract.').slice(0, TEXT_CHARS)
    return {
      label,
      line: `[${label}] "${paper.title}" (${paper.year}): ${about}`,
      text: `${paper.title}. ${paper.abstract ?? ''}`,
      paper,
    }
  })

  // Two smaller questions instead of one big one: a small model answers them better, and when one
  // answer is unusable the other still counts.
  const inLibrary = await compare(ctx, model, gap, question, own)
  const settled = inLibrary.found.some((m) => m.answers === 'fully' && m.quoted)
  const onWeb = settled ? { found: [] } : await compare(ctx, model, gap, question, web)
  const found = [...inLibrary.found, ...onWeb.found]
  const strip = ({ quoted: _q, ...m }: Found): NoveltyMatch => m
  const name = (m: NoveltyMatch) => m.cite ?? m.title

  const full = found.filter((m) => m.answers === 'fully' && m.quoted)
  const first = full[0]
  if (first) {
    return result(
      'answered',
      `Already answered by ${name(first)}${first.where === 'library' ? ', a paper in your library' : ''}: “${first.quote}”`,
      [...full, ...found.filter((m) => m.quoted && m.answers === 'partly')].map(strip),
    )
  }
  const notCompared = [
    ...(libraryFailed ? ['your library, which could not be searched'] : []),
    ...(inLibrary.failure
      ? [`the ${plural(own.length, 'passage')} of your library: ${inLibrary.failure}`]
      : []),
    ...(onWeb.failure ? [`the ${plural(web.length, 'paper')} found online: ${onWeb.failure}`] : []),
  ]
  const missed =
    notCompared.length > 0 ? ` Not compared with ${notCompared.join(' Nor with ')}` : ''
  const unproven = found.find((m) => m.answers === 'fully')
  if (unproven) {
    return result(
      'partly',
      `${name(unproven)} may already answer this, but the quote the model gave is not in that paper’s text. Check it by hand.${missed}`,
      found.filter((m) => m.quoted || m === unproven).map(strip),
    )
  }
  const partly = found.filter((m) => m.quoted)
  if (partly[0]) {
    return result(
      'partly',
      `Partly answered by ${[...new Set(partly.map(name))].join(', ')}. Say what a new study would add to it.${missed}`,
      partly.map(strip),
    )
  }
  if (notCompared.length > 0) {
    return result(
      'not_checked',
      `Not checked: a paper may already answer this.${missed}${/[.!?]$/.test(missed) ? '' : '.'}${failures}`,
    )
  }
  return result(
    'not_found',
    `No match among ${plural(library.length, 'passage')} of your library and ${plural(shownOnline.length, 'paper')} found with ${queries.length} short ${queries.length === 1 ? 'search' : 'searches'}. That is not proof that nobody did it.${failures}`,
  )
}
