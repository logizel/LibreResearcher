# P2: Literature

You build everything from "researcher types a topic" to "confirmed evidence table": the planner, searching 8 sources, getting PDFs, turning them into citable passages on the laptop, screening, and the evidence table. **Your work is the v0.1 release.**

## You own (only edit these)

`packages/feature-literature/` and `docs/plan/p2-literature.md`.

Shared: `packages/contracts/`. Changes there must only add things, never rename or remove, and need both other people's approval.

Anything else, ask its owner. In your own folder you need no approval to merge. See [workflow](../team/workflow.md#who-must-approve-a-pull-request).

Your tables start with `lit_`. Create migrations only with `pnpm --filter @libre/feature-literature db:generate`.

## Start here

```bash
git clone <repository-url> && cd LibreResearcher
pnpm install                                # needs a C++ compiler: see docs/team/setup.md
pnpm dev:fake                               # fake models, no API keys needed
pnpm test packages/feature-literature       # your tests (also: pnpm test --project feature-literature)
pnpm lint && pnpm typecheck && pnpm test    # must pass before every PR
```

Read `CLAUDE.md`, [workflow](../team/workflow.md), [writing-jobs](../team/writing-jobs.md) (**read this before your first job**), [queries and screens](../team/queries-and-screens.md) (**read this before your first screen**) and the [roadmap](roadmap.md).

Your entry points are `packages/feature-literature/src/worker.ts` (jobs, queries, tools, ports) and `src/renderer.tsx` (screens and nav). Never edit `apps/desktop/src/modules.worker.ts` or `modules.ui.ts`: they already include you.

## What the setup already built

| File | What it is |
|---|---|
| `src/worker.ts` | `literatureModule` (a `FeatureModule`): one demo job and **fake ports** (`passages`, `papers`, `evidence`, `search`, `embed`), marked `TODO(P2)` |
| `src/renderer.tsx` | `literatureUI` (a `FeatureUI`): one nav entry "Literature" at `/literature` and a `Home` screen |
| `src/jobs/demo.ts` | `literature.demo`: asks for an approval, stores a row, audits it. A pattern to copy, then delete (with `test/demo.test.ts`, its entry in `worker.ts` and the `demo` line in `renderer.tsx`). Nothing outside your package needs it |
| `src/db/schema.ts` | One placeholder table, `lit_demo_items`. Replace it with the real tables |
| `src/migrations.ts` and `drizzle/` | Migration path and the first generated migration |
| `test/` | `setup.ts` (a project with your jobs and queries, for your tests), a module test, a screen test, and a test that the renderer imports nothing from Node |
| `package.json` | `@huggingface/transformers`, `pdfjs-dist`, `ai` and `react-router` are installed |

## What you get from others

| Thing | From | When | Until then |
|---|---|---|---|
| Job runner, approvals, audit log, model registry (`@libre/core`) | P1 | Already there | |
| `ensurePython()` and `runPython()` | P1 | Early M1 | System Python with `pip install docling` |
| UI components (`@libre/ui`) | P1 | Already there | Build it in your package first, ask P1 to promote it later |

## What you give others

The ports are in `packages/contracts/src/ports.ts`. The fakes in `src/worker.ts` stand in until you replace them in `literatureModule.providePorts`.

| Port | Methods | Used by | Real by |
|---|---|---|---|
| `PassagesPort` | `getPassage(id)`, `searchPassages({ text, limit?, paperIds? })` | P3 (checks, drafting) | M2 |
| `PapersPort` | `getPaper(id)`, `listPapers({ included? })` | P3 (references, DOI check) | M2 |
| `EvidencePort` | `getConfirmedTable()` | P3 (gap finder) | M2 |
| `SearchPort` | `searchPapers({ text, yearFrom?, yearTo?, limit? })` | P3 (novelty checker) | M2 |
| `EmbedPort` | `embed(texts)` | P3 (similarity check) | M2 |
| Route `appRoutes.paper(paperId, passageId?)`, which is `/literature/paper/:id?passage=` | | P3 links claims to your PDF viewer | M2 |

Two rules for the ports:

- `getPassage` returns `null` for a passage with `hiddenTextFlag`, and `searchPassages` never returns one. If your own screens need hidden text, add a separate accessor in your package.
- `pnpm dev:fake` uses fakes for every port, also when yours is real. So a half-finished port cannot stop a teammate. Use `pnpm dev` to try your own ports.

## PDF components covered here

Every box of the requirements diagram is in exactly one person's file. These are yours. Section numbers are from [architecture.md](../architecture.md).

| Component | Section | Status |
|---|---|---|
| PDF.js | 1 | Package installed. Build the viewer at `/literature/paper/:id` (M1) |
| Planner | 6 (agent 1) | Not started (M1) |
| Research agents | 6 (agent 2) | Not started (M1) |
| Screening | 6 (agent 3) | Not started (M1) |
| Paper search | 8 | Not started (M1) |
| Citation chase | 8 | Not started (M1) |
| Library search | 8 | Not started (M1) |
| OpenAlex | 9 | Not started (M1) |
| Semantic Scholar | 9 | Not started (M1) |
| arXiv | 9 | Not started (M1) |
| Crossref | 9 | Not started (M1) |
| PubMed | 9 | Not started (M1) |
| Unpaywall | 9 | Not started (M1). Lookup by DOI only |
| CORE | 9 | Not started (M1). Needs a key: `ctx.secret('core')` |
| DBLP | 9 | Not started (M1) |
| Docling | 10 | Not started (M1). Needs P1's `ensurePython()` |
| PDF.js fallback | 10 | Not started (M1) |
| Hidden-text check | 10 | Not started (M1). Sets `hiddenTextFlag` |
| Embeddings | 10 | Not started (M1). `@huggingface/transformers` installed, see the note below |
| Reranker | 10 | Not started (M1) |
| Screening ranker | 10 | Not started (M1) |

**Note on embeddings.** The library runs in development and in the packaged Linux app (checked on 2026-12-02 without downloading a model). No install script is needed: the blocked ones only add files for graphics cards. Put downloaded models in `ctx.dataDir`. Do not add `onnxruntime-node` or `sharp` yourself.

**Note on PDFs.** [Files and PDFs](../team/queries-and-screens.md#files-and-pdfs) has the code that shows a PDF in the window. PDF.js's helper files are already beside the page.

**Note on source keys.** `ctx.secret('core')`, `ctx.secret('semanticScholar')` and `ctx.settings.unpaywallEmail` work now. The Settings screen has the fields.

**Jobs others start.** Onboarding starts `literature.plan` and reviewers start `literature.research`. Use exactly these types, with the input schemas from `sharedJobs` in contracts.

## M1: v0.1 (literature review)

Your packages and fakes are ready. Build in this order: sources, processing, library search, planner and research agents, screening.

**Planner (agent 1)**
- [x] Reads topic, venue and time window. Writes the research brief, sub-questions, and queries with synonyms (`PlannerInput` and `PlannerOutput`).
- [x] **The job pauses until the researcher approves** (`approval kind: 'plan'`).

**Sources and paper search tool** (8 free APIs, searched in parallel)
- [x] Clients: OpenAlex, Semantic Scholar, arXiv, Crossref, PubMed, Unpaywall (DOI lookup only, not search), CORE (needs a key from settings), DBLP.
- [x] Each client applies rate limits and caching and **logs every query** (`SearchLogEntry`).
- [x] **Search every source in parallel with a year filter.**
- [x] **Merge and de-duplicate by DOI, then arXiv or PubMed ID, then title plus year plus first author.** Use `paperDedupKey()` from contracts.
- [x] Save every paper with an id **before** any agent can use it.
- [x] Rank by relevance.

**Citation chase tool**
- [x] Fetch what a paper cites and what cites it, through Semantic Scholar and OpenAlex.
- [x] **The year filter does not apply here**, so foundational older papers are found.

**Research agents (agent 2)**
- [x] One per sub-question, running in parallel (P1 builds the parallel runner). Jobs are enqueued per sub-question now; core runs them one at a time until P1's parallel runner lands.
- [x] Use paper search and citation chase. Write papers, citation links, and the search log (`ResearchInput` and `ResearchOutput`). No approval step.

**Full text and on-device processing** (no paper text goes to an AI provider)
- [x] Get full text legally, in this order: arXiv, PubMed Central, Unpaywall, Semantic Scholar and OpenAlex links, then CORE. Store PDFs in `<project>/pdfs/`.
- [x] **Docling** splits each PDF into passages, sections and tables, with page positions (`page`, `bbox`) so PDF.js can highlight them. It installs through uv on the first PDF, with a progress bar.
- [x] **PDF.js fallback**: if Docling fails, use basic text extraction with positions instead, *so no paper is lost*.
- [x] **Hidden-text check**: flag text invisible to a reader (white, tiny or off-page) but readable by AI. Set `hiddenTextFlag`. **Flagged text is hidden from agents.**
- [x] **Embeddings**: a small transformers.js model, downloaded once, runs on the CPU, no API key. Vectors go into sqlite-vec in the project file (the extension is already loaded when a project opens).

**Library search tool**
- [x] SQLite FTS5 keyword search plus sqlite-vec meaning search, then the **reranker** (transformers.js) returns the **best 8 to 15 passages**.
- [x] Every result carries its passage id, so agents can only cite what they were shown.

**Screening (agent 3) and ranker**
- [x] **Screening ranker**: a simple TypeScript model that learns from the researcher's include and exclude choices and moves likely-relevant papers to the top.
- [x] **Screening agent**: include and exclude suggestions with reasons. The researcher decides (`approval kind: 'screened_papers'`).
- [x] **Evidence table**: method, dataset, metric and result per included paper. **Each cell is linked to its passage.** The researcher confirms it.

**Screens**
- [x] Paper list, with search progress showing which source and which paper.
- [x] Screening view.
- [x] Evidence table.
- [x] **PDF viewer** (PDF.js) at `/literature/paper/:id`. `?passage=` jumps to the exact page and highlights the passage.

## M2: make your ports real

- [x] Replace the fakes for `passages`, `papers`, `evidence`, `search` and `embed` with your tables, in `literatureModule.providePorts`.
- [ ] Integration checkpoint: P3's writing area runs against your real data.

## M3 and M4

- [ ] Support P3's novelty checker (`SearchPort`) and the similarity check (`EmbedPort`) with whatever they hit in integration.
- [ ] Mock reviewers may send weak points back to research agents (agent 2). Accept a re-run job with extra queries.

## Decisions left to you

Prompts, per-source API quirks and caching lifetimes, the ranker algorithm, the embedding and reranker models, chunk size, the PDF viewer design.

## How to work a milestone

Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p2-literature.md."* M1 is big; plan it in chunks. Branch `p2/<topic>`, open a PR.
