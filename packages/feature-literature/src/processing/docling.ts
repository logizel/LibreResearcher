import fsp from 'node:fs/promises'
import path from 'node:path'
import { installPythonPackages, runPython } from '@libre/core'
import { putBackDecimals } from './decimals'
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
  parent?: { $ref?: string }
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
  run?(pdfPath: string, outDir: string, ctx: DoclingContext, ocr: boolean): Promise<string>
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
    const text = putBackDecimals(cell.text ?? '').trim()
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

/** The line at the top and bottom of every page says nothing about the paper. */
const PAGE_FURNITURE = new Set(['page_header', 'page_footer'])

/** The numbers on a figure's axes and its legend. A figure's caption is real text. */
const isInFigure = (item: DoclingText) =>
  item.label !== 'caption' && (item.parent?.$ref ?? '').startsWith('#/pictures/')

/**
 * Turn Docling's JSON into passages. Headings become the section of the text below them, tables are
 * flattened one row per line, and bboxes are converted to the PDF's bottom-left origin.
 */
export function parseDoclingJson(json: string): ExtractedText[] {
  const doc = JSON.parse(json) as DoclingDocument
  const passages: ExtractedText[] = []
  let section: string | undefined

  for (const item of doc.texts ?? []) {
    const text = putBackDecimals(item.text ?? item.orig ?? '').trim()
    if (!text || PAGE_FURNITURE.has(item.label ?? '') || isInFigure(item)) continue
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

/**
 * Docling and the parts of it that must match. Changing the list installs them again on each
 * computer. Docling 2.15.0 itself accepts newer versions of the others, and then fails on every
 * paper, so they are pinned, and nothing newer than `DOCLING_DAY` is installed with them.
 */
export const DOCLING_PACKAGES = [
  'docling==2.15.0',
  'docling-core==2.18.0',
  'docling-ibm-models==3.3.1',
  'docling-parse==3.3.0',
  'transformers==4.48.3',
  // A computer that installed Docling without the date below has newer versions of these. An
  // install keeps what is there unless it is named.
  'click==8.1.8',
  'huggingface-hub==0.28.1',
  'numpy==2.2.2',
  'pandas==2.2.3',
  'pydantic==2.10.6',
  'scipy==1.15.1',
]
export const DOCLING_DAY = '2025-02-10'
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
/** Fewer letters than this in a whole PDF: it is a scan, and its pages are read as pictures. */
const SCAN_CHARS = 500

/** Where Docling's models are kept, and the file that says they are there. */
function modelPaths(dataDir: string) {
  const dir = path.join(dataDir, 'python', 'docling-models')
  return { dir, ready: path.join(dir, `.ok-${DOCLING_PACKAGES[0]}`) }
}

const doclingEnv = (dataDir: string) => {
  const { dir } = modelPaths(dataDir)
  return { HF_HOME: dir, EASYOCR_MODULE_PATH: path.join(dir, 'easyocr') }
}

export interface DoclingTools {
  installPythonPackages: typeof installPythonPackages
  runPython: typeof runPython
}

/**
 * Installs Docling and downloads its models (about 360 MB) the first time, with progress. Later
 * calls return at once. Call it once before reading papers, so neither counts against one paper's
 * time limit.
 */
export async function installDocling(
  ctx: Pick<DoclingContext, 'dataDir' | 'signal' | 'progress'>,
  platform: string = process.platform,
  tools: DoclingTools = { installPythonPackages, runPython },
): Promise<void> {
  const opts = {
    dataDir: ctx.dataDir,
    signal: ctx.signal,
    onProgress: (progress: { message: string }) => ctx.progress?.(progress.message),
  }
  if (platform === 'linux') {
    await tools.installPythonPackages(CPU_TORCH.packages, { ...opts, indexUrl: CPU_TORCH.indexUrl })
  }
  await tools.installPythonPackages(DOCLING_PACKAGES, { ...opts, before: DOCLING_DAY })

  const models = modelPaths(ctx.dataDir)
  if (await fsp.stat(models.ready).catch(() => null)) return
  ctx.progress?.('Downloading the models that read PDFs (about 360 MB, only once)')
  await fsp.mkdir(models.dir, { recursive: true })
  const result = await tools.runPython(
    [
      '-c',
      'from docling.pipeline.standard_pdf_pipeline import StandardPdfPipeline as P; P.download_models_hf()',
    ],
    { dataDir: ctx.dataDir, signal: ctx.signal, env: doclingEnv(ctx.dataDir) },
  )
  if (result.code !== 0) {
    throw new Error(`Docling's models could not be downloaded: ${lastLine(result.stderr)}`)
  }
  await fsp.writeFile(models.ready, '')
}

/** The line that says what went wrong, at the end of a Python error. */
const lastLine = (stderr: string) =>
  stderr.trim().split(/\r?\n/).at(-1)?.slice(0, 300) || 'no reason given'

/**
 * Run Docling on one PDF and parse what it wrote. Install it first with `installDocling`. A PDF
 * without text is a scan: it is read once more, as pictures. A caller that gets an error, or a
 * paper that takes longer than `DOCLING_PAPER_MS`, should fall back to PDF.js.
 */
export async function extractWithDocling(
  pdfPath: string,
  ctx: DoclingContext,
  deps: DoclingDeps = {},
): Promise<ExtractedText[]> {
  const outDir = path.join(ctx.projectDir, 'pdfs', 'docling', path.basename(pdfPath, '.pdf'))
  const run = deps.run ?? defaultRun
  const passages = parseDoclingJson(await run(pdfPath, outDir, ctx, false))
  if (passages.reduce((n, p) => n + p.text.length, 0) >= SCAN_CHARS) return passages
  const scanned = parseDoclingJson(await run(pdfPath, outDir, ctx, true))
  if (scanned.length === 0) throw new Error('Docling found no text in the PDF')
  return scanned
}

/** The arguments that read one PDF. `python -m docling` is not a program; its `cli.main` is. */
export const doclingArgs = (pdfPath: string, outDir: string, ocr: boolean): string[] => [
  '-m',
  'docling.cli.main',
  pdfPath,
  '--to',
  'json',
  ocr ? '--ocr' : '--no-ocr',
  // Without the pictures of the pages, which are most of the file.
  '--image-export-mode',
  'placeholder',
  '--output',
  outDir,
]

async function defaultRun(
  pdfPath: string,
  outDir: string,
  ctx: DoclingContext,
  ocr: boolean,
): Promise<string> {
  await installDocling(ctx)
  await fsp.mkdir(outDir, { recursive: true })
  const limit = AbortSignal.timeout(DOCLING_PAPER_MS)
  const signal = AbortSignal.any([...(ctx.signal ? [ctx.signal] : []), limit])
  try {
    const result = await runPython(doclingArgs(pdfPath, outDir, ocr), {
      dataDir: ctx.dataDir,
      signal,
      cwd: ctx.projectDir,
      // The models are on the computer: do not ask the internet about them for each paper.
      env: { ...doclingEnv(ctx.dataDir), HF_HUB_OFFLINE: '1' },
    })
    if (result.code !== 0) throw new Error(`Docling failed: ${lastLine(result.stderr)}`)
  } catch (e) {
    if (limit.aborted && !ctx.signal?.aborted) {
      throw new Error(`Docling needed more than ${DOCLING_PAPER_MS / 60_000} minutes`)
    }
    throw e
  }
  const files = (await fsp.readdir(outDir)).filter((name) => name.endsWith('.json')).sort()
  const file = files[0]
  if (!file) throw new Error('Docling wrote no JSON file')
  return fsp.readFile(path.join(outDir, file), 'utf8')
}
