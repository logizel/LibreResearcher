# P2 — Literature

You build everything from "researcher types a topic" to "confirmed evidence table": the planner, searching 8 sources, getting PDFs, turning them into citable passages on the laptop, screening, and the evidence table. **Your work is the v0.1 release.**

## You own (only edit these)
`packages/feature-literature/`
Also shared: `packages/contracts/`. Changes there must only add things, never rename or remove, and need all 3 approvals.
Your tables start with `lit_`. Generate migrations only with `pnpm --filter @libre/feature-literature db:generate`.

## Start here
```bash
git clone <repo> && cd LibreResearcher
pnpm install
LR_FAKE_MODELS=1 pnpm dev                  # no API keys needed
pnpm test packages/feature-literature
pnpm lint && pnpm typecheck && pnpm test   # must pass before every PR
```
Read `CLAUDE.md`, `docs/team/workflow.md`, and `docs/plan/roadmap.md`. Your entry points are `src/worker.ts` (jobs, tools, ports) and `src/renderer.tsx` (screens + nav). Never edit `apps/desktop/src/modules.ts`; it already includes you.

## What you get from others
| Thing | From | When | Until then |
|---|---|---|---|
| Job runner, approvals, audit log, model registry (`@libre/core`) | P1 | Already there | — |
| `ensurePython()` / `runPython()` | P1 | Early M1 | System Python with `pip install docling` |
| UI components (`@libre/ui`) | P1 | Already there | Build it in your package first, ask P1 to promote it later |

## What you give others
All of these are in `packages/contracts/src/ports.ts`. Your fakes are already wired; replace them in `literatureModule.providePorts`.

| Port | Methods | Used by | Real by |
|---|---|---|---|
| `PassagesPort` | `getPassage(id)`, `searchPassages({ text, limit?, paperIds? })` | P3 (checks, drafting) | M2 |
| `PapersPort` | `getPaper(id)`, `listPapers({ included? })` | P3 (references, DOI check) | M2 |
| `EvidencePort` | `getConfirmedTable()` | P3 (gap finder) | M2 |
| `SearchPort` | `searchPapers({ text, yearFrom?, yearTo?, limit? })` | P3 (novelty checker) | M2 |
| `EmbedPort` | `embed(texts)` | P3 (similarity check) | M2 |
| Route `appRoutes.paper(paperId, passageId?)` → `/literature/paper/:id?passage=` | — | P3 links claims to your PDF viewer | M2 |

## M1 — v0.1 (literature review)
**Planner** (agent 1)
- [ ] Reads topic, venue, time window. Writes the research brief, sub-questions, and queries with synonyms (`PlannerInput`/`PlannerOutput`).
- [ ] **The job pauses until the researcher approves** (`approval kind: 'plan'`).

**Sources + paper search tool** (8 free APIs, searched in parallel)
- [ ] Clients:
  - OpenAlex
  - Semantic Scholar
  - arXiv
  - Crossref
  - PubMed
  - Unpaywall (DOI lookup only, not search)
  - CORE (needs a key from settings)
  - DBLP
- [ ] Each client applies rate limits and caching and **logs every query** (`SearchLogEntry`).
- [ ] **Search every source in parallel with a year filter.**
- [ ] **Merge and de-duplicate by DOI, then arXiv or PubMed ID, then title plus year plus first author.** Use `paperDedupKey()` from contracts.
- [ ] Save every paper with an ID **before** any agent can use it.
- [ ] Rank by relevance.

**Citation chase tool**
- [ ] Fetch what a paper cites and what cites it, through Semantic Scholar and OpenAlex.
- [ ] **The year filter doesn't apply here**, so foundational older papers are found.

**Research agents** (agent 2)
- [ ] One per sub-question, running in parallel (P1's runner).
- [ ] Use paper search + citation chase. Write papers, citation links, and the search log. No approval step.

**Full text + on-device processing** (no paper text goes to an AI provider)
- [ ] Get full text legally, in this order: arXiv, PubMed Central, Unpaywall, Semantic Scholar and OpenAlex links, then CORE. Store PDFs in `<project>/pdfs/`.
- [ ] **Docling** splits each PDF into passages, sections and tables, with page positions (`page`, `bbox`) so PDF.js can highlight them. It installs through uv on the first PDF, with a progress bar.
- [ ] **PDF.js fallback**: if Docling fails, use basic text extraction with positions instead, *so no paper is lost*.
- [ ] **Hidden-text check**: flag text invisible to a reader (white, tiny or off-page) but readable by AI. Set `hiddenTextFlag`. **Flagged text is hidden from agents.**
- [ ] **Embeddings**: a small transformers.js model, downloaded once, runs on the CPU, no API key. Vectors go into sqlite-vec in the project file.

**Library search tool**
- [ ] SQLite FTS5 keyword search + sqlite-vec meaning search, then the **reranker** (transformers.js) returns the **best 8–15 passages**.
- [ ] Every result carries its passage ID, so agents can only cite what they were shown.

**Screening** (agent 3 + ranker)
- [ ] **Screening ranker**: a simple TypeScript model that learns from the researcher's include/exclude choices and moves likely-relevant papers to the top.
- [ ] **Screening agent**: include/exclude suggestions with reasons. The researcher decides (`approval kind: 'screened_papers'`).
- [ ] **Evidence table**: method, dataset, metric and result per included paper. **Each cell is linked to its passage.** The researcher confirms it.

**Screens**
- [ ] Paper list, with search progress showing which source and which paper.
- [ ] Screening view.
- [ ] Evidence table.
- [ ] **PDF viewer** (PDF.js) at `/literature/paper/:id`. `?passage=` jumps to the exact page and highlights the passage.

## M2 — make your ports real
- [ ] Replace the fakes for `passages`, `papers`, `evidence`, `search` and `embed` with your tables.
- [ ] Integration checkpoint: P3's writing area runs against your real data.

## M3–M4
- [ ] Support P3's novelty checker (`SearchPort`) and the similarity check (`EmbedPort`) with whatever they hit in integration.
- [ ] Mock reviewers may send weak points back to research agents (agent 2). Accept a re-run job with extra queries.

## Decisions left to you
Prompts, per-source API quirks and caching TTLs, the ranker algorithm, embedding/reranker model choice, chunking size, PDF viewer UI.

## How to work a milestone
Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p2-literature.md."* M1 is big; plan it in chunks (sources → processing → library search → planner/research agents → screening). Branch `p2/<topic>`, open a PR.
