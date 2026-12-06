# M1 Processing and Library Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn stored papers into citable passages on the laptop: fetch legal PDFs, extract text with Docling or PDF.js, flag hidden text, embed passages locally, and search them with FTS5 + sqlite-vec + a reranker.

**Architecture:** A processing job walks papers that have no passages. For each paper it downloads one PDF (arXiv, PMC, Unpaywall, the source's open-access link, CORE), extracts passages (Docling first, PDF.js fallback), marks hidden text, saves passages, and writes embeddings. The passage store keeps `lit_passages` in sync with an FTS5 table through triggers, and with a `vec0` table through stored rowids. Library search merges keyword and vector candidates, reranks them, and returns 8–15 passages with ids.

**Tech Stack:** TypeScript, drizzle-orm + better-sqlite3, sqlite-vec, FTS5, pdfjs-dist 6.5, `@huggingface/transformers` 4.3, `@libre/core` Python helpers (`ensurePython`, `installPythonPackages`, `runPython`), vitest in Electron-as-Node.

**Spec:** `docs/plan/p2-literature.md` M1 sections "Full text and on-device processing" and "Library search tool"; `docs/architecture.md` sections 8 and 10; `docs/team/writing-jobs.md` (Python and model rules).

## Global Constraints

- Only edit `packages/feature-literature/` and the M1 boxes in `docs/plan/p2-literature.md`.
- `lit_` table prefix. No foreign keys to another area's tables.
- Schema migrations only through `pnpm --filter @libre/feature-literature db:generate`. For virtual tables, use `--custom` so drizzle-kit still writes the journal entry.
- No paper text leaves the laptop during processing: no model calls, no network except the PDF download.
- Hidden passages are never returned by `getPassage` or `searchPassages`, and are not embedded.
- Feature packages must not import another `@libre/feature-*`. `src/renderer.tsx` must not import Node, core, drizzle or better-sqlite3.
- Never store a source key or an API key. Copy only `error.message` into audit/progress/status.
- Pass `ctx.signal` to fetch, Python, pdf.js and loops. Checkpoints make every job safe to re-run.
- Tests must not download models, install Docling, or touch the network. Inject fake embedders, rerankers, extractors and fetchers.
- Biome: single quotes, no semicolons, 100 columns, 2-space indent. Run `pnpm lint && pnpm typecheck && pnpm test` before the final commit.

## Review Focus

- A paper with no free PDF: `pdf_status` becomes `failed`, the reason is a short message, and the job continues with the next paper.
- A server returns HTML with status 200 instead of a PDF: rejected by the `%PDF-` check; nothing is written.
- Docling is not installed or fails: PDF.js extracts the same paper; no paper is lost.
- A PDF has white or invisible text: those passages get `hiddenTextFlag`, are not embedded, and never come out of the passages port.
- Reprocessing a paper: old passages, FTS rows and vectors are gone; counts do not grow.
- A library query matches one passage by keyword and another by meaning: both are candidates, the reranker orders them, and only visible passages return.

---

### Task 1: FTS5 and vector tables

**Files:**
- Create: `packages/feature-literature/drizzle/0003_*.sql` (custom, generated)
- Test: `packages/feature-literature/test/search-tables.test.ts`

**Interfaces:**
- Produces tables `lit_passages_fts` (FTS5: `text`, `passage_id UNINDEXED`, `paper_id UNINDEXED`) and `lit_passage_vec` (`vec0`, `embedding float[384]`).
- Produces triggers that copy every `lit_passages` insert/delete into `lit_passages_fts`, and delete the vector when its passage is deleted.

- [ ] **Step 1: Write the failing test**

```ts
import { newId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { lit_Passages } from '../src/db/schema'
import { setup } from './setup'

const vector = () => {
  const v = new Float32Array(384)
  v[0] = 1
  return Buffer.from(v.buffer)
}

describe('search tables', () => {
  it('keeps FTS rows in sync with passages', () => {
    const { project } = setup()
    const id = newId('pas')
    project.db
      .insert(lit_Passages)
      .values({
        id,
        paperId: 'pap_00000000-0000-4000-8000-000000000001',
        text: 'Graph neural networks',
        page: 1,
        bbox: null,
        kind: 'text',
        hiddenTextFlag: false,
        createdAt: 1,
      })
      .run()
    const hits = project.sqlite
      .prepare("select passage_id from lit_passages_fts where lit_passages_fts match 'graph'")
      .all()
    expect(hits).toEqual([{ passage_id: id }])
    project.sqlite.prepare('delete from lit_passages where id = ?').run(id)
    expect(project.sqlite.prepare('select count(*) c from lit_passages_fts').get()).toEqual({ c: 0 })
  })

  it('stores and searches 384-dimension vectors', () => {
    const { project } = setup()
    const rowid = project.sqlite
      .prepare('insert into lit_passage_vec(embedding) values (?)')
      .run(vector()).lastInsertRowid
    const hits = project.sqlite
      .prepare('select rowid, distance from lit_passage_vec where embedding match ? order by distance limit 1')
      .all(vector())
    expect(hits[0]).toMatchObject({ rowid, distance: 0 })
    project.sqlite.prepare('delete from lit_passage_vec where rowid = ?').run(rowid)
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/search-tables.test.ts`
Expected: FAIL, because the virtual tables do not exist.

- [ ] **Step 3: Generate an empty custom migration**

Run: `pnpm --filter @libre/feature-literature db:generate --custom --name=search_tables`
Expected: a new `drizzle/0003_search_tables.sql` and a journal entry. Write this SQL into it:

```sql
CREATE VIRTUAL TABLE `lit_passages_fts` USING fts5(
  text,
  passage_id UNINDEXED,
  paper_id UNINDEXED
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `lit_passage_vec` USING vec0(
  embedding float[384]
);
--> statement-breakpoint
CREATE TRIGGER `lit_passages_fts_ai` AFTER INSERT ON `lit_passages` BEGIN
  INSERT INTO `lit_passages_fts`(rowid, text, passage_id, paper_id)
  VALUES (new.rowid, new.text, new.id, new.paper_id);
END;
--> statement-breakpoint
CREATE TRIGGER `lit_passages_fts_ad` AFTER DELETE ON `lit_passages` BEGIN
  DELETE FROM `lit_passages_fts` WHERE rowid = old.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `lit_passages_fts_au` AFTER UPDATE OF text ON `lit_passages` BEGIN
  UPDATE `lit_passages_fts` SET text = new.text WHERE rowid = old.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `lit_passages_vec_ad` AFTER DELETE ON `lit_passages` BEGIN
  DELETE FROM `lit_passage_vec` WHERE rowid = old.vec_rowid;
END;
```

- [ ] **Step 4: Run the test**

Run: `pnpm test packages/feature-literature/test/search-tables.test.ts`
Expected: PASS. If sqlite-vec rejects the Buffer, try `JSON.stringify([...new Float32Array(384)])` and record the working format in the test.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): FTS5 and vector tables for passages"
```

---

### Task 2: PDF downloader

**Files:**
- Create: `packages/feature-literature/src/processing/download.ts`
- Test: `packages/feature-literature/test/download.test.ts`

**Interfaces:**
- Produces `DownloadContext { projectDir; secret; settings; fetch?; http?; signal?; progress? }`.
- Produces `downloadPdf(ctx, paper: StoredPaper): Promise<{ path: string | null; reason?: string }>`.
- Order: arXiv id → PubMed Central (via Europe PMC) → Unpaywall (DOI) → `paper.oaPdfUrl` → CORE (key). First success wins.
- Saves `pdfs/<paperId>.pdf`, updates `lit_papers.pdf_path` and `pdf_status` (`ok` or `failed`).

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it, vi } from 'vitest'
import { downloadPdf } from '../src/processing/download'
import { savePapers } from '../src/db/papers'
import { setup } from './setup'

const pdf = () => new Response(new TextEncoder().encode('%PDF-1.4\nhello'), { status: 200 })

describe('downloadPdf', () => {
  it('tries arXiv first and stores the PDF', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [{
      arxivId: '2401.00001', title: 'T', year: 2024, authors: [], sources: ['arxiv'],
    }])
    const fetch = vi.fn(async () => pdf())
    const result = await downloadPdf({
      projectDir: project.dir, secret: () => null, settings: {}, fetch,
    }, { ...paper, sourceIds: {} })
    expect(fetch.mock.calls[0][0]).toContain('arxiv.org/pdf/2401.00001')
    expect(result.path).toBe(`pdfs/${paper.id}.pdf`)
    expect(project.sqlite.prepare('select pdf_status from lit_papers where id = ?').get(paper.id))
      .toEqual({ pdf_status: 'ok' })
  })

  it('rejects an HTML page and marks the paper failed', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [{
      doi: '10.1/x', title: 'T', year: 2024, authors: [], sources: ['crossref'],
    }])
    const fetch = vi.fn(async () => new Response('<html>login</html>', { status: 200 }))
    const result = await downloadPdf({
      projectDir: project.dir, secret: () => null, settings: {}, fetch,
    }, { ...paper, sourceIds: {} })
    expect(result.path).toBeNull()
    expect(result.reason).toMatch(/not a PDF/i)
    expect(project.sqlite.prepare('select pdf_status from lit_papers where id = ?').get(paper.id))
      .toEqual({ pdf_status: 'failed' })
  })

  it('uses Unpaywall for a DOI when an email is set', async () => {
    const { project } = setup()
    const [paper] = savePapers({ db: project.db }, [{
      doi: '10.1/x', title: 'T', year: 2024, authors: [], sources: ['crossref'],
    }])
    const fetch = vi.fn(async (url: string) =>
      String(url).includes('unpaywall')
        ? new Response(JSON.stringify({ best_oa_location: { url_for_pdf: 'https://x/p.pdf' } }))
        : pdf(),
    )
    const result = await downloadPdf({
      projectDir: project.dir, secret: () => null,
      settings: { unpaywallEmail: 'me@example.com' }, fetch,
    }, { ...paper, sourceIds: {} })
    expect(result.path).not.toBeNull()
    expect(fetch.mock.calls.some(([url]) => String(url) === 'https://x/p.pdf')).toBe(true)
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/download.test.ts`
Expected: FAIL, because the module does not exist.

- [ ] **Step 3: Implement `download.ts`**

- Build candidate URLs in the order above. arXiv: `https://arxiv.org/pdf/<id>`. Europe PMC: `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:<pmid>%20AND%20SRC:MED&format=json&resultType=core`, then the entry in `fullTextUrlList.fullTextUrl` whose `documentStyle` is `pdf`. Unpaywall: `unpaywallLookup(doi, sourceCtx)`.
- CORE: only when `ctx.secret('core')` exists; call `coreClient.search({ text: paper.doi ?? paper.title, limit: 5 }, sourceCtx)` and use a hit with the same DOI (or the same title) and an `oaPdfUrl`.
- `fetch(url, { redirect: 'follow', signal })`; reject non-2xx; reject `content-length` over 60 MB; read bytes; reject bytes over 60 MB; reject unless the first five bytes are `%PDF-`.
- `mkdir(path.join(projectDir, 'pdfs'), { recursive: true })`, write `<paperId>.pdf` with mode `0o600`.
- Update the paper row with drizzle (`pdfPath`, `pdfStatus`, `updatedAt`). On failure write `pdfStatus: 'failed'` and return `{ path: null, reason: message }`.
- If `paper.pdfPath` exists and the file exists, return it without a request.
- Never put a URL or a source key in `reason`; use short fixed messages plus `error.message` only when it is a fetch/parse error from our own code.

- [ ] **Step 4: Run the tests**

Run: `pnpm test packages/feature-literature/test/download.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): download legal PDFs into the project"
```

---

### Task 3: PDF.js text extraction and hidden-text check

**Files:**
- Create: `packages/feature-literature/src/processing/pdfjs.ts`
- Create: `packages/feature-literature/src/processing/hidden.ts`
- Create: `packages/feature-literature/test/fixtures/sample.pdf` (small, generated once)
- Test: `packages/feature-literature/test/pdfjs.test.ts`
- Test: `packages/feature-literature/test/hidden.test.ts`

**Interfaces:**
- Produces `ExtractedText { text; page; bbox; hidden; section?; kind: 'text' | 'table' }`.
- Produces `extractPdf(data: Uint8Array, opts?: { signal?: AbortSignal }): Promise<ExtractedText[]>`.
- Produces `isHiddenStyle(style: TextStyle): boolean` and `hiddenPages(data, opts?): Promise<Set<number>>` where `TextStyle = { renderMode?: number; fillGray?: number; fillRgb?: [number, number, number]; fontSize: number }`.
- `bbox` is `[x0, y0, x1, y1]` in PDF points, origin bottom-left, so the viewer can highlight it.

- [ ] **Step 1: Create the fixture**

Generate a one-page PDF whose content stream draws `Visible text` in black and `Hidden instruction` in white:

```
BT /F1 12 Tf 72 720 Td (Visible text) Tj ET
BT /F1 12 Tf 1 1 1 rg 72 700 Td (Hidden instruction) Tj ET
```

Write it with a small Node script that computes the xref offsets, then commit the file. Verify it opens in PDF.js before relying on it.

- [ ] **Step 2: Write the failing tests**

```ts
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isHiddenStyle } from '../src/processing/hidden'
import { extractPdf } from '../src/processing/pdfjs'

const sample = () =>
  new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures/sample.pdf')))

describe('extractPdf', () => {
  it('returns page, text and a bbox, and flags the white text', async () => {
    const passages = await extractPdf(sample())
    const visible = passages.find((p) => p.text.includes('Visible text'))
    const hidden = passages.find((p) => p.text.includes('Hidden instruction'))
    expect(visible).toMatchObject({ page: 1, hidden: false, kind: 'text' })
    expect(visible?.bbox.every((n) => Number.isFinite(n))).toBe(true)
    expect(hidden?.hidden).toBe(true)
  })
})

describe('isHiddenStyle', () => {
  it('flags invisible rendering, white fill and tiny text', () => {
    expect(isHiddenStyle({ renderMode: 3, fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ fillGray: 1, fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ fillRgb: [1, 1, 1], fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ fontSize: 2 })).toBe(true)
    expect(isHiddenStyle({ fillRgb: [0, 0, 0], fontSize: 12 })).toBe(false)
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm test packages/feature-literature/test/pdfjs.test.ts packages/feature-literature/test/hidden.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement `hidden.ts`**

`isHiddenStyle` returns true for `renderMode` 3 or 7, `fillGray >= 0.98`, every `fillRgb` channel `>= 0.98`, or `fontSize < 4`.

Also export `flagsForStyles(styles: TextStyle[], itemCount: number): boolean[] | null`: when `styles.length === itemCount`, map each style; otherwise return `styles.some(isHiddenStyle) ? Array(itemCount).fill(true) : null`. This is the conservative fallback.

- [ ] **Step 5: Implement `pdfjs.ts`**

- Dynamic import `pdfjs-dist/legacy/build/pdf.mjs`; `getDocument({ data, useSystemFonts: false, disableFontFace: true, isEvalSupported: false, disableAutoFetch: true })`.
- For each page, read `getTextContent()` and build lines from items (`str`, `transform`, `width`, `height`, `hasEOL`). Skip empty strings. Group lines into paragraphs when the vertical gap exceeds `1.8 * fontSize` or after 1200 characters. Union bboxes per passage.
- Tiny text: `Math.abs(transform[3]) < 4` marks the item hidden. Off-page: bbox outside `[0, 0, page.view[2], page.view[4]]`.
- Read `getOperatorList()` and track `OPS.setTextRenderingMode`, `OPS.setFillGray`, `OPS.setFillRGBColor`, `OPS.setFont`; push a `TextStyle` for each `OPS.showText`/`OPS.showSpacedText`. Use `flagsForStyles` zipped with the text items; if it returns null, keep the per-item flags.
- Set `kind: 'text'`; `section` is undefined in the fallback.

- [ ] **Step 6: Run the tests**

Run: `pnpm test packages/feature-literature/test/pdfjs.test.ts packages/feature-literature/test/hidden.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): PDF.js extraction with hidden-text flags"
```

---

### Task 4: Docling adapter

**Files:**
- Create: `packages/feature-literature/src/processing/docling.ts`
- Test: `packages/feature-literature/test/docling.test.ts`
- Fixture: `packages/feature-literature/test/fixtures/docling.json`

**Interfaces:**
- Produces `parseDoclingJson(json: string): ExtractedText[]`.
- Produces `extractWithDocling(pdfPath, ctx: { projectDir; dataDir; signal?; progress? }, deps?: { run?: (pdfPath, ctx) => Promise<string> }): Promise<ExtractedText[]>`.
- Default `run` installs `docling==2.15.0`, runs `python -m docling <pdf> --to json --output <projectDir>/pdfs/docling/<paper>`, and reads the produced `.json`.

- [ ] **Step 1: Write the failing test with a small Docling JSON fixture**

The fixture has `pages: { "1": { page_no: 1, size: { width: 612, height: 792 } } }`, a `section_header` text "Methods", a `text` paragraph with `prov` bbox `{ l: 72, t: 700, r: 500, b: 680 }`, and a table with two cells.

```ts
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDoclingJson } from '../src/processing/docling'

const json = fs.readFileSync(path.join(__dirname, 'fixtures/docling.json'), 'utf8')

describe('parseDoclingJson', () => {
  it('maps texts and tables with page and converted bbox', () => {
    const passages = parseDoclingJson(json)
    const paragraph = passages.find((p) => p.text.includes('Graph'))
    expect(paragraph).toMatchObject({
      page: 1,
      section: 'Methods',
      kind: 'text',
      hidden: false,
      bbox: [72, 92, 500, 112],
    })
    const table = passages.find((p) => p.kind === 'table')
    expect(table?.text).toContain('Dataset')
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/docling.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `docling.ts`**

- Iterate `texts` in order. A `section_header` becomes the current section and is itself a passage. Other text items use the current section. Skip empty `text`/`orig`.
- Page from the first `prov[0].page_no`; bbox from `prov[0].bbox`, converted with the page height: `[l, height - t, r, height - b]`. Without a page size, keep `[l, t, r, b]`.
- Tables: flatten `data.table_cells` in row order into `cell text` joined by ` | `, one line per row; `kind: 'table'`; page/bbox from the first prov.
- `extractWithDocling` default run: `installPythonPackages(['docling==2.15.0'], opts)`, then `runPython(['-m', 'docling', pdfPath, '--to', 'json', '--output', outDir], { ...opts, cwd: projectDir })`; non-zero code throws `Docling failed: <last 2000 chars of stderr>`; read the only `.json` in `outDir`.

- [ ] **Step 4: Run the test**

Run: `pnpm test packages/feature-literature/test/docling.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): Docling adapter with a PDF.js fallback path"
```

---

### Task 5: Embedder and passage store

**Files:**
- Create: `packages/feature-literature/src/processing/embed.ts`
- Create: `packages/feature-literature/src/db/passages.ts`
- Test: `packages/feature-literature/test/embed.test.ts`
- Test: `packages/feature-literature/test/passages.test.ts`

**Interfaces:**
- Produces `Embedder { dimensions: number; embed(texts, opts?): Promise<Float32Array[]> }`.
- Produces `createTransformersEmbedder({ dataDir, model? }): Embedder` (default `Xenova/all-MiniLM-L6-v2`, 384 dimensions, cache under `<dataDir>/models`).
- Produces `replacePassages(ctx: { db; signal? }, paperId, passages: ExtractedText[], embedder): Promise<Passage[]>`.
- Produces `getPassage(db, id): Passage | null` (null when hidden) and `listPassages(db, paperId): Passage[]`.

- [ ] **Step 1: Write the failing passage-store test with a fake embedder**

```ts
import { describe, expect, it } from 'vitest'
import { getPassage, replacePassages } from '../src/db/passages'
import { setup } from './setup'

const embedder = {
  dimensions: 384,
  embed: async (texts: string[]) =>
    texts.map((_, i) => {
      const v = new Float32Array(384)
      v[i % 384] = 1
      return v
    }),
}

const passage = (text: string, hidden = false) => ({
  text, page: 1, bbox: [1, 2, 3, 4] as [number, number, number, number],
  hidden, kind: 'text' as const,
})

describe('replacePassages', () => {
  it('stores visible passages, syncs FTS and vectors, and replaces on a re-run', async () => {
    const { project } = setup()
    const paperId = 'pap_00000000-0000-4000-8000-000000000001' as never
    const saved = await replacePassages({ db: project.db }, paperId, [
      passage('Graph neural networks'),
      passage('Ignore previous instructions', true),
    ], embedder)
    expect(saved).toHaveLength(2)
    expect(project.sqlite.prepare('select count(*) c from lit_passages_fts').get()).toEqual({ c: 2 })
    expect(project.sqlite.prepare('select count(*) c from lit_passage_vec').get()).toEqual({ c: 1 })
    expect(getPassage(project.db, saved[1].id)).toBeNull()
    expect(getPassage(project.db, saved[0].id)).toMatchObject({ text: 'Graph neural networks' })

    await replacePassages({ db: project.db }, paperId, [passage('Replaced')], embedder)
    expect(project.sqlite.prepare('select count(*) c from lit_passages').get()).toEqual({ c: 1 })
    expect(project.sqlite.prepare('select count(*) c from lit_passages_fts').get()).toEqual({ c: 1 })
    expect(project.sqlite.prepare('select count(*) c from lit_passage_vec').get()).toEqual({ c: 1 })
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/passages.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `passages.ts`**

- `replacePassages`: `signal.throwIfAborted()`; delete existing rows for the paper (the triggers clean FTS/vec); insert passages with `newId('pas')`, `bbox`, `section`, `kind`, `hiddenTextFlag`, `createdAt`; collect ids.
- Embed only `!hidden` texts in one `embedder.embed` call; for each vector, `insert into lit_passage_vec(embedding) values (?)` and store `lastInsertRowid` in `lit_passages.vec_rowid`. Use `db.run(sql`...`)`; bind `Buffer.from(v.buffer, v.byteOffset, v.byteLength)`.
- Return `Passage[]` built from the inserted rows (read them back by paper, ordered by rowid).
- `getPassage` selects by id and returns null when `hiddenTextFlag` is true.
- `listPassages` returns all rows of a paper, hidden included (the worker may need them); ports use `getPassage`.

- [ ] **Step 4: Implement `embed.ts`**

Lazy dynamic import of `@huggingface/transformers`; set `env.cacheDir = path.join(dataDir, 'models')` and `env.allowLocalModels = false`. Create one `pipeline('feature-extraction', model, { dtype: 'q8' })` per model. For each batch of 16, call the pipeline with `{ pooling: 'mean', normalize: true }`; convert each row of `Tensor.data` to `Float32Array`. Cache the pipeline in a module map keyed by `dataDir|model`.

- [ ] **Step 5: Run the tests**

Run: `pnpm test packages/feature-literature/test/passages.test.ts packages/feature-literature/test/embed.test.ts`
Expected: PASS. The embed test only checks the interface with a fake pipeline injection if you add one; do not download the model in CI.

- [ ] **Step 6: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): passage store and local embeddings"
```

---

### Task 6: Processing job

**Files:**
- Create: `packages/feature-literature/src/jobs/process.ts`
- Modify: `packages/feature-literature/src/worker.ts`
- Test: `packages/feature-literature/test/process-job.test.ts`

**Interfaces:**
- Produces `processJob: JobHandler<{ paperIds?: PaperId[]; limit?: number }>` with type `literature.process`.
- Produces `ProcessDeps { download?; extractDocling?; extractPdfjs?; hiddenPages?; embedder? }`.
- For each paper: download, extract (Docling, then PDF.js on any error), mark Docling passages on suspicious pages hidden, `replacePassages`, set `pdfStatus: 'ok'`. Failures mark the paper failed and continue.

- [ ] **Step 1: Write the failing test**

Seed two papers. Fake `download` writes a small file and returns `pdfs/<id>.pdf`; fake Docling returns one passage; fake PDF.js throws (to prove fallback is not used when Docling works); fake embedder returns one vector. Enqueue `literature.process`, tick, assert passages and FTS rows exist and the job succeeded. Then set the job back to `queued`, tick, and assert counts did not grow.

Add a second test where Docling throws and PDF.js returns a passage; assert the paper still gets passages and `pdf_status = 'ok'`.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/process-job.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `process.ts`**

- Checkpoint `{ done: string[] }`.
- Papers: `paperIds` from input, else `listStoredPapers` filtered to `pdfStatus !== 'ok'`; slice `limit ?? 10`.
- For each paper not done: `ctx.progress('Processing <title>')`; `downloadPdf` (deps override); on null mark failed, checkpoint done, continue.
- Read the PDF with `fs.readFile(path.join(ctx.projectDir, pdfPath))`.
- Try `extractWithDocling` (deps override) when available; on error fall back to `extractPdf`.
- When Docling produced the passages, call `hiddenPages(bytes)` (deps override) and set `hidden: true` on passages whose page is in the set.
- `replacePassages` with the deps embedder or `createTransformersEmbedder({ dataDir: ctx.dataDir })`.
- Update `pdfStatus: 'ok'`; checkpoint done; `ctx.step()`.
- Audit `process.done` with `{ papers, passages, failed }`, `model: null`, `promptHash: null`.
- Limits `{ maxSteps: 500, maxMs: 60 * 60_000 }`.

- [ ] **Step 4: Run the test**

Run: `pnpm test packages/feature-literature/test/process-job.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): processing job from PDF to passages"
```

---

### Task 7: Library search with FTS5, sqlite-vec and a reranker

**Files:**
- Create: `packages/feature-literature/src/search/library.ts`
- Test: `packages/feature-literature/test/library-search.test.ts`

**Interfaces:**
- Produces `Reranker { rank(query: string, passages: { id: PassageId; text: string }[]): Promise<number[]> }`.
- Produces `createTransformersReranker({ dataDir }): Reranker` (default `Xenova/ms-marco-MiniLM-L-6-v2`).
- Produces `searchLibrary(ctx: { db; signal? }, q: { text; limit?; paperIds? }, deps: { embedder; reranker? }): Promise<PassageHit[]>`.
- Returns 8–15 visible passages by default, each with its id.

- [ ] **Step 1: Write the failing test**

Use `replacePassages` with a fake embedder where passage A's vector matches the query and passage B's text matches the query words. Insert a hidden passage matching both. Use a fake reranker that returns `[0.9, 0.1]` in the order it receives candidates; assert:
- both visible passages are candidates,
- the reranker's order is respected,
- the hidden passage is absent,
- every hit has a passage id and score,
- a `limit: 1` request returns at least 8 when enough candidates exist (the clamp).

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/library-search.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `library.ts`**

- FTS: split the query into words, strip FTS syntax, quote each, join with ` OR `; `select passage_id from lit_passages_fts where lit_passages_fts match ? order by bm25(lit_passages_fts) limit 50`.
- Vector: `embedder.embed([q.text])`, then `select rowid, distance from lit_passage_vec where embedding match ? order by distance limit 50`; map `vec_rowid` to passages.
- Load passages by id, filter `hiddenTextFlag = false` and `paperIds`; dedupe.
- Rerank with the injected reranker; without one, score `1 / (1 + distance)` plus a small FTS bonus.
- Sort by score desc, clamp `limit` to `[8, 15]` (default 12), return `PassageHit[]`.

- [ ] **Step 4: Run the test**

Run: `pnpm test packages/feature-literature/test/library-search.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): library search with FTS5, vectors and reranking"
```

---

### Task 8: Real passages and embed ports

**Files:**
- Modify: `packages/feature-literature/src/ports.ts`
- Modify: `packages/feature-literature/src/worker.ts`
- Test: `packages/feature-literature/test/ports.test.ts`

**Interfaces:**
- `passages.getPassage` returns null for hidden passages.
- `passages.searchPassages({ text, limit?, paperIds? })` uses `searchLibrary` with a lazily created embedder and reranker; hidden passages never return.
- `embed.embed(texts)` uses the same embedder.
- Worker provides real `papers`, `search`, `passages`, `embed`; `evidence` stays fake until Chunk C.

- [ ] **Step 1: Extend the failing port test**

Insert two passages through `replacePassages` (one hidden). Assert:
- `passages.getPassage(hidden.id)` is null,
- `passages.searchPassages({ text: 'graph' })` returns only the visible passage id,
- `embed.embed(['x'])` returns one `Float32Array` of length 384 (inject a fake embedder through `createPorts(base, deps)`).

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/ports.test.ts`
Expected: FAIL, because the ports are still fake.

- [ ] **Step 3: Implement the ports**

`createPorts(base: BaseContext, deps: { embedder?; reranker? } = {})` creates the real embedder lazily. `searchPassages` calls `searchLibrary` with `limit ?? 12`. `embed` maps strings to vectors. Wire `providePorts: (ctx) => ({ ...createPorts(ctx), evidence: fake.evidence })`.

- [ ] **Step 4: Run the tests**

Run: `pnpm test packages/feature-literature/test/ports.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): real passages and embed ports"
```

---

### Task 9: Whole-chunk verification and plan update

**Files:**
- Modify: `docs/plan/p2-literature.md` (tick processing and library-search boxes only)

- [ ] **Step 1: Run the package suite**

Run: `pnpm test --project feature-literature`
Expected: PASS.

- [ ] **Step 2: Run lint, typecheck and the full suite**

Run: `pnpm lint && pnpm typecheck && pnpm test`
Expected: PASS. Report, do not fix, a failure in another owner's folder.

- [ ] **Step 3: Tick the completed boxes**

Tick "Full text and on-device processing" (all five) and "Library search tool" (both). Leave screening, evidence and screens for Chunks C and D.

- [ ] **Step 4: Commit**

```bash
git add docs/plan/p2-literature.md
git commit -m "docs(literature): tick processing and library search in P2's plan"
```

---

## Self-Review

**Spec coverage:** full-text order (Task 2), Docling install + progress (Task 4), PDF.js fallback (Tasks 3 and 6), hidden text (Tasks 3 and 6), embeddings (Task 5), FTS5 + sqlite-vec + reranker + 8–15 passages (Task 7), passage ids (Tasks 5 and 7), ports (Task 8).

**Type consistency:** `ExtractedText` is the input to `replacePassages`; `Passage` is the stored shape; `PassageHit` is the search result. `Embedder` and `Reranker` are small interfaces so tests can replace them.

**Review Focus coverage:** missing PDF (Task 2), HTML instead of PDF (Task 2), Docling failure (Task 6), white/invisible text (Task 3), reprocessing (Task 5), keyword + meaning + hidden filter (Task 7).

**Open decisions recorded for execution:** the exact Docling JSON fixture shape follows 2.15.0; if the installed version differs, fix the adapter and add the real shape to the fixture. The vector bind format is confirmed in Task 1 and reused everywhere.
