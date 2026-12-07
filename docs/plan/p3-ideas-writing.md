# P3: Ideas and Writing

You build everything after the evidence table: finding gaps, debating them, the manuscript editor, drafting, every quality check, mock reviewers, and export. **You own the app's core promise: nothing in the paper is made up.**

## You own (only edit these)

`packages/feature-ideas/`, `packages/feature-writing/` and `docs/plan/p3-ideas-writing.md`.

Shared: `packages/contracts/`. Changes there must only add things, never rename or remove, and need both other people's approval.

Anything else, ask its owner. In your own folders you need no approval to merge. See [workflow](../team/workflow.md#who-must-approve-a-pull-request).

Your tables start with `idea_` and `wr_`. Create migrations only with `pnpm --filter @libre/feature-ideas db:generate` and `pnpm --filter @libre/feature-writing db:generate`.

## Start here

```bash
git clone <repository-url> && cd LibreResearcher
pnpm install                                # needs a C++ compiler: see docs/team/setup.md
pnpm dev:fake                               # fake models, fake papers, passages and runs; no keys needed
pnpm test packages/feature-writing packages/feature-ideas   # your tests (or --project feature-writing --project feature-ideas)
pnpm lint && pnpm typecheck && pnpm test    # must pass before every PR
```

Read `CLAUDE.md`, [workflow](../team/workflow.md), [writing-jobs](../team/writing-jobs.md) (**read this before your first job**), [queries and screens](../team/queries-and-screens.md) (**read this before your first screen**) and the [roadmap](roadmap.md).

Your entry points are `src/worker.ts` and `src/renderer.tsx` in each package. Never edit `apps/desktop/src/modules.worker.ts` or `modules.ui.ts`, and **never import from `feature-literature` or `feature-experiments`**: `pnpm lint` and CI fail if you do. Use the ports.

## What the setup already built

| Where | What it is |
|---|---|
| `packages/feature-ideas/src/worker.ts`, `renderer.tsx` | `ideasModule` and `ideasUI`: a demo job, a nav entry "Ideas" at `/ideas`, a `Home` screen |
| `packages/feature-writing/src/worker.ts`, `renderer.tsx` | `writingModule` and `writingUI`: a demo job, a nav entry "Writing" at `/writing`, a `Home` screen |
| `packages/feature-writing/src/checks/loadPassages.ts` | `loadClaimPassages(ports, ids)`: reads the passages a claim cites through the port. The pattern for your checks. Its test uses `createFakePorts()` and no literature code |
| `src/jobs/demo.ts` (both) | A demo job that asks for an approval, stores a row, audits it. Copy the pattern, then delete it (with `test/demo.test.ts`, its entry in `worker.ts` and the `demo` line in `renderer.tsx`). Nothing outside your packages needs it |
| `src/db/schema.ts` (both) | A placeholder table each (`idea_` and `wr_` prefixes). Replace them |
| `package.json` of `feature-writing` | `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`, `ai` and `react-router` are installed |
| `feature-ideas` `providePorts` | A **fake** `IdeasPort`, marked `TODO(P3)`. Replace it at M3 |
| `test/setup.ts` (both) | A project with your jobs and queries, for your tests |

## What you get from others (all have fakes from day one)

| Port or thing | From | Real by | Fake data |
|---|---|---|---|
| `PassagesPort` (`getPassage`, `searchPassages`) | P2 | M2 | `createFakePorts()` in `@libre/contracts/testing` |
| `PapersPort` (`getPaper`, `listPapers`) | P2 | M2 | same |
| `EvidencePort` (`getConfirmedTable`) | P2 | M2 | same |
| `SearchPort` (`searchPapers`) | P2 | M2 | same |
| `EmbedPort` (`embed`) | P2 | M2 | same |
| `RunsPort` (`getRun`, `listRuns`) | P1 | M3 | same |
| `appRoutes.paper(paperId, passageId?)` | contracts | M2 | The route helper exists; P2's PDF screen arrives at M2 |
| Job runner, approvals, audit log (`listAudit`), model registry | P1 (`@libre/core`) | Already there | |

How the fakes reach you:

- **In tests:** `createFakePorts()`, with overrides if you want.
- **Running the app:** with `pnpm dev:fake`, every port is a fake, also one that P2 or P1 has already made real. With `pnpm dev`, the real ports are used (today they are stubs with fake data).
- Passages marked `hiddenTextFlag` are never returned by `PassagesPort`.

## What you give others

| Thing | Used by | Real by |
|---|---|---|
| `IdeasPort` (`getChosenGap`, `listGaps`) | P1 (experiments), your writing area | M3. A fake until then |
| The job `writing.draft` | other areas, through `ctx.enqueue` | M4 |

Use the type and input schema from `sharedJobs` in contracts for `writing.draft`. Mock reviewers send work back to other areas by **starting jobs**, not by importing code: `ctx.enqueue(key, sharedJob('literature.research', ...))`, `sharedJob('experiments.experiment', { gapId, request })`. Until the owner has built such a job, it fails by itself with "not available yet", and yours goes on.

## PDF components covered here

Every box of the requirements diagram is in exactly one person's file. These are yours. Section numbers are from [architecture.md](../architecture.md).

| Component | Section | Status |
|---|---|---|
| TipTap | 1 | Packages installed. Editor not started (M1) |
| Pandoc | 2 | Not started (M4) |
| BibTeX / CSL | 2 | Not started (M4) |
| Zotero API | 2 | Not started (M4) |
| Gap finder | 6 (agent 4) | Not started (M3) |
| Idea debate | 6 (agent 5) | Not started (M3) |
| Drafting | 6 (agent 7) | Not started (M4) |
| Mock reviewers | 6 (agent 8) | Not started (M4) |
| Claim checker | 7 | Not started (M1). `claimChecker` is a model-assignment id; see below |
| Quote match | 7 | Not started (M1) |
| Numbers match | 7 | Not started (M1) |
| DOI check | 7 | Not started (M4) |
| Similarity | 7 | Not started (M4) |
| Venue rules | 7 | Not started (M4) |
| Verify | 8 | Not started (M1) |

## M1: editor and per-claim checks (against fake data)

**Editor** (TipTap, in `feature-writing`)
- [x] **Claims are locked blocks tied to their passages.**
- [x] **AI text stays highlighted until accepted.**
- [x] **Each section keeps its version history** (`SectionVersion`).

**Checks run on every claim, and again after every edit.** Failures are highlighted in the editor for the researcher to fix or delete.
- [x] **Claim checker.**
  - Every cited id must exist.
  - Then two API models **from different families** each judge whether the passage supports the claim. `ctx.models.forAgent('claimChecker')` gives you both as `{ ref, model }` entries. Keep each `ref` in the verdict (`ClaimCheckerOutput`).
  - Both must agree; otherwise the claim is flagged **"unsure"**.
  - If the researcher has not set up two families yet, `forAgent` throws or settings are refused. Show every claim as "unsure" with a link to settings.
- [x] **Quote match.** Quoted text must match the source exactly, **character for character**.
- [x] **Numbers match.** Every number must trace to a logged run or to a passage containing it. Otherwise it becomes a placeholder like **`[VALUE: verify]`**.
- [x] **Verify tool.** Runs the claim checker on one claim. Agents check their own work with it, and the editor runs it when the researcher edits a claim. Return it from `FeatureModule.tools`.

Use `generateText` with `Output.object` for model output. `generateObject` is deprecated. See [writing-jobs](../team/writing-jobs.md#calling-a-model).

## M2: real data

- [x] Switch from fakes to P2's real ports. No code change if you only used ports. Test with `pnpm dev` (without `dev:fake`).
- [x] **Clicking a claim jumps to the exact page** in P2's PDF viewer: `navigate(appRoutes.paper(paperId, passageId))`.

## M3: ideas (`feature-ideas`)

- [x] **Gap finder (agent 4).** Reads the confirmed evidence table (`EvidencePort`). Finds empty cells, contradicting results, and future work nobody did. **Several model families propose gaps, then review each other anonymously** (`forAgent('gapFinder')` returns several models). No approval step. Use `GapFinderInput` and `GapFinderOutput`.
- [x] **Idea debate (agent 5).** For the strongest gaps: an **advocate**, a **skeptic**, and a **novelty checker** that searches again for prior work through `SearchPort`. The output is shown **as an argument map rather than a score** (`ArgumentMap`). **The researcher picks the gap** (`approval kind: 'chosen_gap'`).
- [x] Screens: gap list and argument map.
- [x] **Real `IdeasPort`.** Replace the fake in `ideasModule.providePorts` with your `idea_` tables.

## M4: draft, review, final checks, export

- [x] **Drafting agent (agent 7).** Reads the gap, evidence table, runs and venue structure. Writes section by section, **every claim carrying a passage id and every number a run id**. The researcher approves through the editor.
- [x] **Mock reviewers (agent 8).** Several reviewer agents plus an **area chair** critique the draft against the venue's review criteria. The researcher picks which points to act on. Weak points are sent back to research agents, the experiment agent or drafting (`ctx.enqueue`).
- [x] **Before-export checks:**
  - **DOI check.** Look up every reference on Crossref to confirm it exists and its details match. Every reference must also be cited in the text.
  - **Similarity.** Compare the draft with every collected paper: exact word overlap catches copied phrasing, and embeddings (`EmbedPort`) catch close paraphrase. **Say plainly that it covers the project's papers, not the whole web the way iThenticate does.**
  - **Venue rules.** Template, page and word limits, required sections, citation style, double-blind anonymization, AI-use statement.
  - **AI-use statement, methods section and search methodology** are generated from the core audit log (`listAudit` from `@libre/core`).
- [x] **Export.**
  - Runs only after the checks pass and the researcher signs off (`approval kind: 'submission'`).
  - **Pandoc** produces Word, LaTeX or PDF using the venue's template, with citations through citeproc (IEEE, APA).
  - **BibTeX and CSL**: the reference list is written from stored paper records, **never from model text**.
- [x] **Zotero API.** Sync the project's references into the researcher's Zotero library (key: `ctx.secret('zotero')`), and import papers they already have there.

*Done on branch `finish-pdf` (2026-12-07): agents 4, 5, 7 and 8, the real `IdeasPort`, the final checks, export through Pandoc and Typst, Zotero push and pull, and the Reviews and Submission screens. See the "As built" notes in [architecture.md](../architecture.md), sections 2, 6 and 7. Not tried yet: real Pandoc output, and real models for the new agents.*

## Decisions left to you

Prompts, the TipTap extension design, how "accepted" AI text is tracked, similarity thresholds, the venue template data format, how Pandoc gets installed (bundled or downloaded on first export), and the argument-map design.

## How to work a milestone

Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p3-ideas-writing.md."* Branch `p3/<topic>`, open a PR.
