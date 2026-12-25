import { z } from 'zod'
import { PaperIdSchema, PassageIdSchema } from './ids'

export const SourceIdSchema = z.enum([
  'openalex',
  'semanticscholar',
  'arxiv',
  'crossref',
  'pubmed',
  'unpaywall',
  'core',
  'dblp',
])
export type SourceId = z.infer<typeof SourceIdSchema>

/** How screens name each source. */
export const SOURCE_LABELS: Record<SourceId, string> = {
  openalex: 'OpenAlex',
  semanticscholar: 'Semantic Scholar',
  arxiv: 'arXiv',
  crossref: 'Crossref',
  pubmed: 'PubMed',
  unpaywall: 'Unpaywall',
  core: 'CORE',
  dblp: 'DBLP',
}

export const PaperSchema = z.object({
  id: PaperIdSchema,
  doi: z.string().optional(),
  arxivId: z.string().optional(),
  pmid: z.string().optional(),
  title: z.string(),
  year: z.number().int(),
  authors: z.array(z.string()),
  venue: z.string().optional(),
  abstract: z.string().optional(),
  oaPdfUrl: z.string().optional(),
  sources: z.array(SourceIdSchema),
})
export type Paper = z.infer<typeof PaperSchema>

export const PassageSchema = z.object({
  id: PassageIdSchema,
  paperId: PaperIdSchema,
  text: z.string(),
  page: z.number().int(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  section: z.string().optional(),
  kind: z.enum(['text', 'table']),
  hiddenTextFlag: z.boolean(),
})
export type Passage = z.infer<typeof PassageSchema>

export const PassageHitSchema = z.object({ passage: PassageSchema, score: z.number() })
export type PassageHit = z.infer<typeof PassageHitSchema>

export const CitationSchema = z.object({
  citingPaperId: PaperIdSchema,
  citedPaperId: PaperIdSchema,
})
export type Citation = z.infer<typeof CitationSchema>

export const SearchLogEntrySchema = z.object({
  source: SourceIdSchema,
  query: z.string(),
  subQuestionId: z.string().optional(),
  resultCount: z.number().int(),
  ts: z.number(),
  /** Why the source could not be searched. A failed search is not "0 results". */
  error: z.string().optional(),
})
export type SearchLogEntry = z.infer<typeof SearchLogEntrySchema>

export const ScreeningDecisionSchema = z.object({
  paperId: PaperIdSchema,
  decision: z.enum(['include', 'exclude']),
  reason: z.string(),
  by: z.enum(['agent', 'researcher']),
})
export type ScreeningDecision = z.infer<typeof ScreeningDecisionSchema>

export const EvidenceCellSchema = z.object({
  paperId: PaperIdSchema,
  /**
   * `conditions` is what the result depends on, in the paper's own terms, such as "without explicit
   * regularization, full-batch gradient descent". A finding quoted without it can say the opposite.
   */
  column: z.enum(['method', 'dataset', 'metric', 'result', 'conditions']),
  value: z.string(),
  passageId: PassageIdSchema,
  confirmed: z.boolean(),
  /** The words of the passage that the value rests on, checked against its text. */
  quote: z.string().optional(),
})
export type EvidenceCell = z.infer<typeof EvidenceCellSchema>

const DOI_PREFIX = /^(https?:\/\/(dx\.)?doi\.org\/|doi:)/i
const ARXIV_PREFIX = /^arxiv:/i

/** Lowercase, turn punctuation into spaces, collapse whitespace. */
function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function lastName(author: string | undefined): string {
  const parts = (author ?? '').trim().split(/\s+/)
  return (parts[parts.length - 1] ?? '').toLowerCase()
}

/**
 * A second identity for the same work under different ids: an arXiv preprint, its conference
 * version and a video record each have their own DOI, but share the title and first author.
 * Null when the title is too short to tell works apart, such as "Introduction".
 */
export function paperTitleKey(p: Pick<Paper, 'title' | 'authors'>): string | null {
  const title = normalizeTitle(p.title).replace(/ /g, '')
  const author = lastName(p.authors[0])
  if (title.length < 25 || author === '') return null
  return `${title}|${author}`
}

/**
 * Stable identity for de-duplicating papers across sources. First available of:
 * doi, arXiv id (version stripped), pmid, then normalized title + year + first author.
 */
export function paperDedupKey(
  p: Pick<Paper, 'doi' | 'arxivId' | 'pmid' | 'title' | 'year' | 'authors'>,
): string {
  if (p.doi) return `doi:${p.doi.trim().replace(DOI_PREFIX, '').toLowerCase()}`
  if (p.arxivId) {
    return `arxiv:${p.arxivId.trim().replace(ARXIV_PREFIX, '').replace(/v\d+$/i, '')}`
  }
  if (p.pmid) return `pmid:${p.pmid.trim()}`
  return `tyfa:${normalizeTitle(p.title)}|${p.year}|${lastName(p.authors[0])}`
}

/**
 * The authors that are people. Sources sometimes list an organization with a year as an author,
 * such as "Association for Computational Linguistics 2026", and a citation would then read
 * "2026 et al.". A person's name has no digits.
 */
export function personAuthors(authors: string[]): string[] {
  return authors.filter((name) => !/\d/.test(name))
}
