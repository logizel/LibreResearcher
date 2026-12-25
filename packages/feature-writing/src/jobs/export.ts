import fs from 'node:fs/promises'
import path from 'node:path'
import type { JobHandler, Ports, Proof, ProofId } from '@libre/contracts'
import { runProgram } from '@libre/core'
import { z } from 'zod'
import {
  citedPapers,
  loadManuscript,
  loadPaper,
  loadVenue,
  type ManuscriptSectionData,
  projectInfo,
  sameTitle,
} from '../db/manuscript'
import { wr_Exports } from '../db/schema'
import { docExhibits, docToMarkdown, escapeMarkdown } from '../doc'
import { citeKeys, toBibtex, toCslJson } from '../export/bibtex'
import { copyFigures } from '../export/figures'
import { theoremAppendix, theoremNames } from '../export/theorems'
import { ensureCsl, ensurePandoc, ensureTypst, type ToolOptions } from '../export/tools'
import { templateNote } from '../venues'
import { latestFinalChecks } from './finalChecks'

export const EXPORT_FORMATS = ['docx', 'latex', 'pdf'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export const ExportInputSchema = z.object({
  formats: z.array(z.enum(EXPORT_FORMATS)).min(1).max(3),
})
export type ExportInput = z.infer<typeof ExportInputSchema>

export interface ExportDeps {
  ensurePandoc?: (opts: ToolOptions) => Promise<string>
  ensureTypst?: (opts: ToolOptions) => Promise<string>
  ensureCsl?: typeof ensureCsl
  run?: typeof runProgram
  now?: () => Date
}

/** YAML for Pandoc's title block, with Markdown values. JSON strings are valid YAML. */
function yamlBlock(fields: Record<string, string | string[]>): string {
  const lines = Object.entries(fields).map(([k, v]) =>
    Array.isArray(v)
      ? `${k}:\n${v.map((x) => `  - ${JSON.stringify(x)}`).join('\n')}`
      : `${k}: ${JSON.stringify(v)}`,
  )
  return `---\n${lines.join('\n')}\n---`
}

/**
 * The whole paper as Pandoc Markdown. The abstract goes into the title block; every other section
 * is a heading; the references come last, made by citeproc or BibTeX from the cited papers.
 */
export function manuscriptMarkdown(opts: {
  title: string
  authors?: string[]
  sections: ManuscriptSectionData[]
  citeKey: (passageId: string) => string | undefined
  anonymous: boolean
  /** Print the AI-use statement. Yes when left out. */
  aiStatement?: boolean
  /** The theorems the claims cite, in the order they appear. Printed in full in an appendix. */
  proofs?: Proof[]
}): string {
  const names = theoremNames(opts.proofs ?? [])
  const markdown = (doc: unknown) => docToMarkdown(doc, opts.citeKey, (id) => names.get(id))
  const abstract = opts.sections.find((s) => sameTitle(s.title, 'Abstract'))
  const header: Record<string, string | string[]> = { title: escapeMarkdown(opts.title) }
  if (opts.anonymous) header.author = ['Anonymous authors']
  else if (opts.authors?.length) header.author = opts.authors.map(escapeMarkdown)
  if (abstract?.text.trim()) header.abstract = markdown(abstract.doc)
  const body = opts.sections
    .filter((s) => s !== abstract && (s.text.trim() || docExhibits(s.doc).length > 0))
    .filter((s) => opts.aiStatement !== false || !sameTitle(s.title, 'AI-use statement'))
    .map((s) => `# ${s.title}\n\n${markdown(s.doc)}`)
  const appendix = opts.proofs?.length ? [theoremAppendix(opts.proofs)] : []
  return [yamlBlock(header), ...body, ...appendix, '# References\n\n::: {#refs}\n:::', ''].join(
    '\n\n',
  )
}

/** The theorems the manuscript cites, in order. Throws if one has no accepted proof. */
export async function citedTheorems(
  ports: Pick<Ports, 'runs'>,
  sections: ManuscriptSectionData[],
): Promise<Proof[]> {
  const ids = new Set(sections.flatMap((s) => s.claims.flatMap((c) => c.proofIds ?? [])))
  const proofs: Proof[] = []
  for (const id of ids as Set<ProofId>) {
    const proof = await ports.runs.getProof?.(id)
    if (proof?.status !== 'verified') {
      throw new Error(
        `The paper cites the theorem ${proof?.theorem ?? id}, which has no accepted proof.`,
      )
    }
    proofs.push(proof)
  }
  return proofs
}

const stampOf = (d: Date) => d.toISOString().slice(0, 19).replace(/[:T]/g, '-')

interface Checkpoint {
  stamp?: string
  done: ExportFormat[]
}

/**
 * Turns the manuscript into the venue's formats with Pandoc: Word (with the venue's citation
 * style), LaTeX (the venue's document class, natbib and a BibTeX file) and PDF (through Typst, so
 * no LaTeX install is needed). It runs only when the newest final checks passed and still describe
 * the manuscript, and only after the researcher signs off on the submission.
 */
export function createExportJob(deps: ExportDeps = {}): JobHandler<ExportInput> {
  return {
    type: 'writing.export',
    input: ExportInputSchema,
    limits: { maxMs: 30 * 60_000 },

    async run(ctx, input) {
      const mustPass = () => {
        const checks = latestFinalChecks(ctx.db)
        if (!checks) throw new Error('Run the final checks before exporting.')
        if (checks.stale) {
          throw new Error('The manuscript changed after the final checks. Run them again.')
        }
        if (!checks.ok) throw new Error('The final checks did not pass. Fix what they found first.')
        return checks
      }
      const checks = mustPass()
      const { profile } = loadVenue(ctx.db)
      const paper = loadPaper(ctx.db)
      const title = paper.title.trim() || projectInfo(ctx.db).name
      const inPaper = profile.aiStatementInPaper !== false
      const layout = templateNote(profile)

      const outcome = ctx.approval('submission', 'submission', {
        title: `Export "${title}" for ${profile.name}`,
        formats: input.formats,
        finalChecksId: checks.id,
        checks: checks.results.map((r) => ({ check: r.check, ok: r.ok, detail: r.detail })),
        ...(layout ? { note: layout } : {}),
        statement: [
          'I have read the whole manuscript and I take responsibility for every claim in it.',
          inPaper
            ? 'The AI-use statement is printed in the paper, and I have checked that it is true.'
            : 'The AI-use statement is not printed in the paper. I will give it to the venue myself.',
        ].join(' '),
      })
      if (outcome.status === 'rejected') return { exported: 0 }
      // The researcher may have edited while the sign-off was waiting.
      mustPass()

      const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? { done: [] }
      const stamp = checkpoint.stamp ?? stampOf((deps.now ?? (() => new Date()))())
      ctx.checkpoint({ ...checkpoint, stamp })

      const sections = loadManuscript(ctx.db)
      const { papers, paperOfPassage } = await citedPapers(ctx.ports, sections, ctx.signal)
      const keys = citeKeys(papers)
      const markdown = manuscriptMarkdown({
        title,
        authors: paper.authors,
        aiStatement: inPaper,
        sections,
        citeKey: (id) => {
          const cited = paperOfPassage.get(id as never)
          return cited ? keys.get(cited) : undefined
        },
        anonymous: profile.doubleBlind,
        proofs: await citedTheorems(ctx.ports, sections),
      })
      const bib = toBibtex(papers, keys)
      const csl = JSON.stringify(toCslJson(papers, keys), null, 2)

      const tools: ToolOptions = {
        dataDir: ctx.dataDir,
        signal: ctx.signal,
        progress: (m) => ctx.progress(m),
      }
      const run = deps.run ?? runProgram
      const pandoc = await (deps.ensurePandoc ?? ensurePandoc)(tools)
      const style = await (deps.ensureCsl ?? ensureCsl)(profile.citationStyle, tools)

      const done = new Set(checkpoint.done)
      let exported = 0
      for (const [n, format] of input.formats.entries()) {
        if (done.has(format)) continue
        ctx.signal.throwIfAborted()
        ctx.progress(`Exporting ${format.toUpperCase()}`, { done: n, total: input.formats.length })
        const folder = path.posix.join('exports', `${stamp}-${format}`)
        const dir = path.join(ctx.projectDir, ...folder.split('/'))
        await fs.mkdir(dir, { recursive: true })
        await fs.writeFile(path.join(dir, 'manuscript.md'), markdown)
        await fs.writeFile(path.join(dir, 'references.bib'), bib)
        await fs.writeFile(path.join(dir, 'references.json'), csl)
        await fs.copyFile(style, path.join(dir, 'style.csl'))
        const figures = await copyFigures(
          ctx.projectDir,
          dir,
          sections.map((s) => s.doc),
        )

        const out = { docx: 'paper.docx', latex: 'paper.tex', pdf: 'paper.pdf' }[format]
        const args =
          format === 'latex'
            ? [
                'manuscript.md',
                '-s',
                '--natbib',
                '--bibliography',
                'references.bib',
                '-V',
                `documentclass=${profile.latexClass}`,
                '-o',
                out,
              ]
            : [
                'manuscript.md',
                '-s',
                '--citeproc',
                '--bibliography',
                'references.json',
                '--csl',
                'style.csl',
                '-o',
                format === 'pdf' ? 'paper.typ' : out,
              ]
        const result = await run(pandoc, args, { cwd: dir, signal: ctx.signal })
        if (result.code !== 0) {
          throw new Error(`Pandoc could not write ${out}: ${result.stderr.trim().slice(-600)}`)
        }
        // Not Pandoc's own `--pdf-engine`: it moves the figures to a folder that Typst may not read.
        if (format === 'pdf') {
          const typst = await (deps.ensureTypst ?? ensureTypst)(tools)
          const pdf = await run(typst, ['compile', 'paper.typ', out], {
            cwd: dir,
            signal: ctx.signal,
          })
          if (pdf.code !== 0) {
            throw new Error(`Typst could not write ${out}: ${pdf.stderr.trim().slice(-600)}`)
          }
        }
        const files = [
          'manuscript.md',
          'references.bib',
          'references.json',
          'style.csl',
          ...figures,
          ...(format === 'pdf' ? ['paper.typ'] : []),
          out,
        ]
        ctx.db
          .insert(wr_Exports)
          .values({ id: `${ctx.jobId}:${format}`, format, folder, files, createdAt: Date.now() })
          .onConflictDoNothing()
          .run()
        ctx.audit({
          actor: 'system',
          action: 'export.done',
          model: null,
          promptHash: null,
          detail: { format, folder, references: papers.length },
        })
        done.add(format)
        exported++
        ctx.checkpoint({ stamp, done: [...done] })
        ctx.dataChanged('exports')
      }
      return { exported, folder: `exports/${stamp}-*` }
    },
  }
}

export const exportJob = createExportJob()
