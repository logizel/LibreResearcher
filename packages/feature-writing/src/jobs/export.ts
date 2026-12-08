import fs from 'node:fs/promises'
import path from 'node:path'
import type { JobHandler } from '@libre/contracts'
import { runProgram } from '@libre/core'
import { z } from 'zod'
import {
  citedPapers,
  loadManuscript,
  loadVenue,
  type ManuscriptSectionData,
  projectInfo,
  sameTitle,
} from '../db/manuscript'
import { wr_Exports } from '../db/schema'
import { docToMarkdown } from '../doc'
import { citeKeys, toBibtex, toCslJson } from '../export/bibtex'
import { ensureCsl, ensurePandoc, ensureTypst, type ToolOptions } from '../export/tools'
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

/** YAML for Pandoc's title block. JSON strings are valid YAML, so every value is safe. */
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
  sections: ManuscriptSectionData[]
  citeKey: (passageId: string) => string | undefined
  anonymous: boolean
}): string {
  const abstract = opts.sections.find((s) => sameTitle(s.title, 'Abstract'))
  const header: Record<string, string | string[]> = { title: opts.title }
  if (opts.anonymous) header.author = ['Anonymous authors']
  if (abstract?.text.trim()) header.abstract = abstract.text.trim()
  // The AI-use statement stays in the app, for a venue's submission form: it is not part of
  // the paper's text.
  const body = opts.sections
    .filter((s) => s !== abstract && s.text.trim() && !sameTitle(s.title, 'AI-use statement'))
    .map((s) => `# ${s.title}\n\n${docToMarkdown(s.doc, opts.citeKey)}`)
  return [yamlBlock(header), ...body, '# References\n\n::: {#refs}\n:::', ''].join('\n\n')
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
      const project = projectInfo(ctx.db)

      const outcome = ctx.approval('submission', 'submission', {
        title: `Export "${project.name}" for ${profile.name}`,
        formats: input.formats,
        finalChecksId: checks.id,
        checks: checks.results.map((r) => ({ check: r.check, ok: r.ok, detail: r.detail })),
        statement:
          'I have read the whole manuscript, I take responsibility for every claim in it, and I will disclose the use of AI wherever the venue asks for it.',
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
        title: project.name,
        sections,
        citeKey: (id) => {
          const paper = paperOfPassage.get(id as never)
          return paper ? keys.get(paper) : undefined
        },
        anonymous: profile.doubleBlind,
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
                '--citeproc',
                '--bibliography',
                'references.json',
                '--csl',
                'style.csl',
                ...(format === 'pdf'
                  ? [`--pdf-engine=${await (deps.ensureTypst ?? ensureTypst)(tools)}`]
                  : []),
                '-o',
                out,
              ]
        const result = await run(pandoc, args, { cwd: dir, signal: ctx.signal })
        if (result.code !== 0) {
          throw new Error(`Pandoc could not write ${out}: ${result.stderr.trim().slice(-600)}`)
        }
        const files = ['manuscript.md', 'references.bib', 'references.json', 'style.csl', out]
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
