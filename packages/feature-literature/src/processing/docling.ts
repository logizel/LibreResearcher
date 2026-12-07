import fsp from 'node:fs/promises'
import path from 'node:path'
import { installPythonPackages, runPython } from '@libre/core'
import type { ExtractedText } from './types'

type Box = [number, number, number, number]

interface DoclingBbox {
  l: number
  t: number
  r: number
  b: number
  coord_origin?: 'TOPLEFT' | 'BOTTOMLEFT' | string
}

interface DoclingProv {
  page_no?: number
  bbox?: DoclingBbox
}

interface DoclingText {
  label?: string
  text?: string
  orig?: string
  prov?: DoclingProv[]
}

interface DoclingCell {
  text?: string
  start_row_offset_idx?: number
  start_col_offset_idx?: number
}

interface DoclingTable {
  prov?: DoclingProv[]
  data?: { table_cells?: DoclingCell[] }
}

interface DoclingDocument {
  texts?: DoclingText[]
  tables?: DoclingTable[]
  pages?: Record<string, { size?: { width?: number; height?: number } }>
}

export interface DoclingContext {
  projectDir: string
  /** The app's folder; Docling installs into its shared Python environment. */
  dataDir: string
  signal?: AbortSignal
  progress?(message: string): void
}

export interface DoclingDeps {
  /** Returns Docling's JSON. Tests replace it so they never install Python. */
  run?(pdfPath: string, outDir: string, ctx: DoclingContext): Promise<string>
}

function pageHeight(doc: DoclingDocument, page: number): number | undefined {
  return doc.pages?.[String(page)]?.size?.height
}

/** Docling measures from the top of the page by default; passages use the PDF's bottom-left. */
function toBox(prov: DoclingProv | undefined, height: number | undefined): Box {
  const bbox = prov?.bbox
  if (!bbox) return [0, 0, 0, 0]
  if (bbox.coord_origin === 'BOTTOMLEFT' || height === undefined) {
    return [bbox.l, bbox.b, bbox.r, bbox.t]
  }
  return [bbox.l, height - bbox.t, bbox.r, height - bbox.b]
}

function tableText(table: DoclingTable): string {
  const rows = new Map<number, { column: number; text: string }[]>()
  for (const cell of table.data?.table_cells ?? []) {
    const text = cell.text?.trim()
    if (!text) continue
    const row = cell.start_row_offset_idx ?? 0
    const column = cell.start_col_offset_idx ?? 0
    const cells = rows.get(row) ?? []
    cells.push({ column, text })
    rows.set(row, cells)
  }
  return [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, cells]) =>
      cells
        .sort((a, b) => a.column - b.column)
        .map((cell) => cell.text)
        .join(' | '),
    )
    .join('\n')
}

/**
 * Turn Docling's JSON into passages. Headings become the section of the text below them, tables are
 * flattened one row per line, and bboxes are converted to the PDF's bottom-left origin.
 */
export function parseDoclingJson(json: string): ExtractedText[] {
  const doc = JSON.parse(json) as DoclingDocument
  const passages: ExtractedText[] = []
  let section: string | undefined

  for (const item of doc.texts ?? []) {
    const text = (item.text ?? item.orig ?? '').trim()
    if (!text) continue
    const prov = item.prov?.[0]
    const page = prov?.page_no ?? 1
    if (item.label === 'section_header') section = text
    passages.push({
      text,
      page,
      bbox: toBox(prov, pageHeight(doc, page)),
      hidden: false,
      section,
      kind: 'text',
    })
  }

  for (const table of doc.tables ?? []) {
    const text = tableText(table)
    if (!text) continue
    const prov = table.prov?.[0]
    const page = prov?.page_no ?? 1
    passages.push({
      text,
      page,
      bbox: toBox(prov, pageHeight(doc, page)),
      hidden: false,
      section,
      kind: 'table',
    })
  }

  return passages
}

/** Docling and the torch it runs on. Changing them installs them again on each computer. */
export const DOCLING_PACKAGES = ['docling==2.15.0']
/**
 * On Linux, the torch from PyPI brings CUDA's libraries, several GB: installing Docling took more
 * than the job's hour on a fresh computer (M2 finding 9). The CPU build is a few hundred MB.
 * Windows and macOS get a CPU build from PyPI anyway.
 */
export const CPU_TORCH = {
  indexUrl: 'https://download.pytorch.org/whl/cpu',
  packages: ['torch==2.5.1', 'torchvision==0.20.1'],
}
/** A paper that Docling has not read in this time is read with PDF.js instead. */
export const DOCLING_PAPER_MS = 5 * 60_000

/**
 * Installs Docling the first time, with progress. Later calls return at once. Call it once before
 * reading papers, so the install never counts against one paper's time limit.
 */
export async function installDocling(
  ctx: Pick<DoclingContext, 'dataDir' | 'signal' | 'progress'>,
  platform: string = process.platform,
): Promise<void> {
  const opts = {
    dataDir: ctx.dataDir,
    signal: ctx.signal,
    onProgress: (progress: { message: string }) => ctx.progress?.(progress.message),
  }
  if (platform === 'linux') {
    await installPythonPackages(CPU_TORCH.packages, { ...opts, indexUrl: CPU_TORCH.indexUrl })
  }
  await installPythonPackages(DOCLING_PACKAGES, opts)
}

/**
 * Run Docling on one PDF and parse what it wrote. Install it first with `installDocling`. A caller
 * that gets an error, or a paper that takes longer than `DOCLING_PAPER_MS`, should fall back to
 * PDF.js.
 */
export async function extractWithDocling(
  pdfPath: string,
  ctx: DoclingContext,
  deps: DoclingDeps = {},
): Promise<ExtractedText[]> {
  const outDir = path.join(ctx.projectDir, 'pdfs', 'docling', path.basename(pdfPath, '.pdf'))
  const run = deps.run ?? defaultRun
  return parseDoclingJson(await run(pdfPath, outDir, ctx))
}

async function defaultRun(pdfPath: string, outDir: string, ctx: DoclingContext): Promise<string> {
  await installDocling(ctx)
  await fsp.mkdir(outDir, { recursive: true })
  const signal = AbortSignal.any([
    ...(ctx.signal ? [ctx.signal] : []),
    AbortSignal.timeout(DOCLING_PAPER_MS),
  ])
  const result = await runPython(['-m', 'docling', pdfPath, '--to', 'json', '--output', outDir], {
    dataDir: ctx.dataDir,
    signal,
    cwd: ctx.projectDir,
  })
  if (result.code !== 0) {
    throw new Error(`Docling failed: ${result.stderr.slice(-2000)}`)
  }
  const files = (await fsp.readdir(outDir)).filter((name) => name.endsWith('.json')).sort()
  const file = files[0]
  if (!file) throw new Error('Docling wrote no JSON file')
  return fsp.readFile(path.join(outDir, file), 'utf8')
}
