import {
  type JobContext,
  type JobHandler,
  type PaperId,
  type PassageId,
  PassageIdSchema,
  type QueryHandler,
  type ResearchInput,
} from '@libre/contracts'
import { createLiteratureModule, type LiteratureModuleDeps } from '@libre/feature-literature/worker'
import { sql } from 'drizzle-orm'
import { z } from 'zod'

// Puts real literature data into a project for the integration e2e test, with no network and no
// key. It runs the literature area's own research and process jobs. Only three things are fake:
// the search source, Docling (it fails, so the real PDF.js fallback runs) and the embedder. The PDF
// is downloaded by the area's own code from a server the test starts on this computer.

type SourceClient = NonNullable<NonNullable<LiteratureModuleDeps['research']>['clients']>[number]

/** The one paper the fake source finds. No DOI or arXiv id, so nothing else goes to the network. */
export const SEED_PAPER = {
  title: 'Attention for integration tests',
  year: 2024,
  authors: ['Ada Lovelace'],
}

const SUB_QUESTION = { id: 'sq-seed', text: 'Does attention help translation?' }
const RESEARCH_INPUT: ResearchInput = {
  subQuestion: SUB_QUESTION,
  queries: [{ subQuestionId: SUB_QUESTION.id, text: 'attention translation', synonyms: [] }],
}

function fakeSource(pdfUrl: string): SourceClient {
  return {
    id: 'openalex',
    search: async () => [{ ...SEED_PAPER, oaPdfUrl: pdfUrl, sources: ['openalex'] }],
  }
}

/** The size of the area's real embedding model, so the vectors fit its table. */
const DIMENSIONS = 384
const fakeEmbedder = {
  dimensions: DIMENSIONS,
  embed: async (texts: string[]) =>
    texts.map((_, i) => {
      const vector = new Float32Array(DIMENSIONS)
      vector[i % DIMENSIONS] = 1
      return vector
    }),
}

/** Runs one of the literature area's own jobs, built with `deps`, inside this test job. */
function runLiteratureJob(
  ctx: JobContext,
  deps: LiteratureModuleDeps,
  type: string,
  input: unknown,
): Promise<unknown> {
  const job = createLiteratureModule(deps).jobs.find((j) => j.type === type)
  if (!job) throw new Error(`The literature area has no job "${type}"`)
  return job.run(ctx, job.input.parse(input))
}

const SeedInput = z.object({ pdfUrl: z.url() })

/** Finds the seed paper, whose PDF is at `pdfUrl`, and stores it. */
const seedResearch: JobHandler<z.infer<typeof SeedInput>> = {
  type: 'test.lit.research',
  input: SeedInput,
  run: (ctx, { pdfUrl }) =>
    runLiteratureJob(
      ctx,
      { research: { clients: [fakeSource(pdfUrl)], citationClients: [] } },
      'literature.research',
      RESEARCH_INPUT,
    ),
}

/** Downloads the stored papers' PDFs and turns them into passages. */
const seedProcess: JobHandler<null> = {
  type: 'test.lit.process',
  input: z.null(),
  run: (ctx) =>
    runLiteratureJob(
      ctx,
      {
        process: {
          extractDocling: async () => {
            throw new Error('Docling is not used in tests')
          },
          embedder: fakeEmbedder,
        },
      },
      'literature.process',
      {},
    ),
}

export const literatureSeedJobs = [seedResearch, seedProcess]

interface StoredPassage {
  id: PassageId
  paperId: PaperId
  page: number
  hidden: number
}

/**
 * The stored passages. No port lists passages, so this reads the literature table itself. It breaks
 * loudly if that table changes, which is what an integration test should do.
 */
const storedPassages: QueryHandler<undefined> = {
  input: z.undefined(),
  run: (ctx) =>
    ctx.db.all<StoredPassage>(
      sql`select id, paper_id as paperId, page, hidden_text_flag as hidden from lit_passages order by page, id`,
    ),
}

/** What other areas see through the literature ports. */
const portPapers: QueryHandler<undefined> = {
  input: z.undefined(),
  run: (ctx) => ctx.ports.papers.listPapers(),
}
const portPassage: QueryHandler<{ id: PassageId }> = {
  input: z.object({ id: PassageIdSchema }),
  run: (ctx, { id }) => ctx.ports.passages.getPassage(id),
}

const Text = z.object({ text: z.string() })

// The ones below reach the network or load the local models, so only the real-key test uses them.

const portEvidence: QueryHandler<undefined> = {
  input: z.undefined(),
  run: (ctx) => ctx.ports.evidence.getConfirmedTable(),
}
const portSearchPapers: QueryHandler<z.infer<typeof Text>> = {
  input: Text,
  maxMs: 120_000,
  run: (ctx, { text }) => ctx.ports.search.searchPapers({ text, limit: 5 }),
}
const portSearchPassages: QueryHandler<z.infer<typeof Text>> = {
  input: Text,
  // The first call downloads the embedding and reranking models.
  maxMs: 600_000,
  run: (ctx, { text }) => ctx.ports.passages.searchPassages({ text }),
}
/** The length of each vector, since a screen cannot get a `Float32Array` back as one. */
const portEmbed: QueryHandler<z.infer<typeof Text>> = {
  input: Text,
  maxMs: 600_000,
  run: async (ctx, { text }) => (await ctx.ports.embed.embed([text, text])).map((v) => v.length),
}

export const literatureSeedQueries = {
  'lit.passages': storedPassages,
  'ports.papers': portPapers,
  'ports.passage': portPassage,
  'ports.evidence': portEvidence,
  'ports.searchPapers': portSearchPapers,
  'ports.searchPassages': portSearchPassages,
  'ports.embed': portEmbed,
}
