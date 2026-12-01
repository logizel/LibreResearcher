# P3 — Ideas + Writing

You build everything after the evidence table: finding gaps, debating them, the manuscript editor, drafting, every quality check, mock reviewers, and export. **You own the app's core promise: nothing in the paper is made up.**

## You own (only edit these)
`packages/feature-ideas/`, `packages/feature-writing/`
Also shared: `packages/contracts/`. Changes there must only add things, never rename or remove, and need all 3 approvals.
Your tables start with `idea_` and `wr_`. Generate migrations only with `pnpm --filter @libre/feature-<ideas|writing> db:generate`.

## Start here
```bash
git clone <repo> && cd LibreResearcher
pnpm install
LR_FAKE_PORTS=1 LR_FAKE_MODELS=1 pnpm dev   # fake papers, passages and runs; no keys needed
pnpm test packages/feature-writing packages/feature-ideas
pnpm lint && pnpm typecheck && pnpm test    # must pass before every PR
```
Read `CLAUDE.md`, `docs/team/workflow.md`, and `docs/plan/roadmap.md`. Your entry points are `src/worker.ts` and `src/renderer.tsx` in each package. Never edit `apps/desktop/src/modules.ts`, and **never import from `feature-literature` or `feature-experiments`**; CI fails if you do. Use the ports.

## What you get from others (all have fakes from day one)
| Port / thing | From | Real by | Fake data |
|---|---|---|---|
| `PassagesPort` (`getPassage`, `searchPassages`) | P2 | M2 | `createFakePorts()` in `@libre/contracts/testing` |
| `PapersPort` (`getPaper`, `listPapers`) | P2 | M2 | same |
| `EvidencePort` (`getConfirmedTable`) | P2 | M2 | same |
| `SearchPort` (`searchPapers`) | P2 | M2 | same |
| `EmbedPort` (`embed`) | P2 | M2 | same |
| `RunsPort` (`getRun`, `listRuns`) | P1 | M3 | same |
| `appRoutes.paper(paperId, passageId?)` | contracts | M2 | Route exists in contracts; P2's screen lands at M2 |
| Job runner, approvals, audit log (`listAudit`), model registry | P1 (`@libre/core`) | Already there | — |

## What you give others
Nothing that others wait on. Mock reviewers send work back to other areas by **enqueuing jobs** (`research`, `experiment`, `drafting`), not by importing code.

## M1 — editor + per-claim checks (against fake data)
**Editor** (TipTap, in `feature-writing`)
- [ ] **Claims are locked blocks tied to their passages.**
- [ ] **AI text stays highlighted until accepted.**
- [ ] **Each section keeps its version history** (`SectionVersion`).

**Checks run on every claim, and again after every edit.** Failures are highlighted in the editor for the researcher to fix or delete.
- [ ] **Claim checker.**
  - Every cited ID must exist.
  - Then two API models **from different families** each judge whether the passage supports the claim (`ModelRegistry.forAgent('claimChecker')` gives you both).
  - Both must agree; otherwise the claim is flagged **"unsure"**.
  - If the researcher hasn't set up two families yet, every claim shows "unsure" with a link to settings.
- [ ] **Quote match.** Quoted text must match the source exactly, **character for character**.
- [ ] **Numbers match.** Every number must trace to a logged run or to a passage containing it. Otherwise it becomes a placeholder like **`[VALUE: verify]`**.
- [ ] **Verify tool.** Runs the claim checker on one claim. Agents check their own work with it, and the editor runs it when the researcher edits a claim.

## M2 — real data
- [ ] Switch from fakes to P2's real ports (no code change if you only used ports; test with `pnpm dev` without `LR_FAKE_PORTS`).
- [ ] **Clicking a claim jumps to the exact page** in P2's PDF viewer (`navigate(appRoutes.paper(paperId, passageId))`).

## M3 — ideas (`feature-ideas`)
- [ ] **Gap finder** (agent 4). Reads the confirmed evidence table (`EvidencePort`). Finds:
  - empty cells
  - contradicting results
  - future work nobody did

  **Several model families propose gaps, then review each other anonymously** (`forAgent('gapFinder')` returns several models). No approval step.
- [ ] **Idea debate** (agent 5). For the strongest gaps:
  - an **advocate**
  - a **skeptic**
  - a **novelty checker** that searches again for prior work via `SearchPort`

  The output is shown **as an argument map rather than a score**. **The researcher picks the gap** (`approval kind: 'chosen_gap'`).
- [ ] Screens: gap list and argument map.

## M4 — draft, review, final checks, export
- [ ] **Drafting agent** (agent 7). Reads the gap, evidence table, runs and venue structure. Writes section by section, **every claim carrying a passage ID and every number a run ID**. The researcher approves through the editor.
- [ ] **Mock reviewers** (agent 8). Several reviewer agents plus an **area chair** critique the draft against the venue's review criteria. The researcher picks which points to act on. Weak points are sent back to research agents, the experiment agent or drafting (enqueue jobs).
- [ ] **Before-export checks:**
  - **DOI check.** Look up every reference on Crossref to confirm it exists and its details match. Every reference must also be cited in the text.
  - **Similarity.** Compare the draft with every collected paper: exact word overlap catches copied phrasing, and embeddings (`EmbedPort`) catch close paraphrase. **Say plainly that it covers the project's papers, not the whole web the way iThenticate does.**
  - **Venue rules.** Template, page and word limits, required sections, citation style, double-blind anonymization, AI-use statement.
  - **AI-use statement, methods section and search methodology** are generated from the core audit log (`listAudit`).
- [ ] **Export.**
  - Runs only after the checks pass and the researcher signs off (`approval kind: 'submission'`).
  - **Pandoc** produces Word, LaTeX or PDF using the venue's template, with citations through citeproc (IEEE, APA).
  - **BibTeX/CSL**: the reference list is written from stored paper records, **never from model text**.
- [ ] **Zotero API.** Sync the project's references into the researcher's Zotero library, and import papers they already have there.

## Decisions left to you
Prompts, TipTap extension design, how "accepted" AI text is tracked, similarity thresholds, venue template data format, how Pandoc gets installed (bundle vs download on first export), and the argument-map UI.

## How to work a milestone
Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p3-ideas-writing.md."* Branch `p3/<topic>`, open a PR.
