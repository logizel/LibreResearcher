# LibreResearcher — Scaffolding + 3-person work split (design)

Status: approved 2026-12-01. Source requirements: [`docs/LibreResearcher.pdf`](../../LibreResearcher.pdf), transcribed into [`docs/architecture.md`](../../architecture.md).

**Changes made while building** (the text below has been corrected to match; see `docs/plan/00-setup.md` for the full list):
- The module lists are two files, `apps/desktop/src/modules.worker.ts` and `modules.ui.ts`, not one `modules.ts`. One file would have pulled database code into the window.
- Approvals are enforced by an `ownership` commit status (`.github/workflows/ownership.yml`, `scripts/check-ownership.mjs`), not by GitHub's code-owner review. Your own folder needs no approval, someone else's folder needs its owner, and `packages/contracts` needs both other people.
- The import rule is `scripts/check-boundaries.mjs`, run by `pnpm lint`, not a Biome or ESLint rule.
- Two more ports exist: `SearchPort` and `EmbedPort`, both provided by literature.
- `pnpm dev:fake` runs the app with `LR_FAKE_PORTS=1` (every port is a fake) and `LR_FAKE_MODELS=1`.
- Contracts round 2, before the split starts: screens read data through `feature:call` and `FeatureModule.queries`, handlers start jobs with `ctx.enqueue`, source keys and settings reach worker code, `IdeasPort` exists, and jobs that one area starts in another have fixed names. See `docs/team/contracts.md`.
- Lists that used to be repeated in P1's code (channels, ports, agents, source keys) are taken from contracts, so a contract PR passes CI alone. See `docs/team/workflow.md`.
- The page is served from `app://libre/`, not from a file. Development has its own profile.

## Context
`docs/LibreResearcher.pdf` describes an open-source Electron desktop app that takes a researcher from topic → submission-ready paper with 8 agents, local SQLite storage, on-device PDF processing, sandboxed experiments, and strict "nothing fabricated" checks. The repo is empty (README, LICENSE).

Three people will build it, and the user is setting up the scaffolding and planning docs first. **Hard requirement: once the split is done, the three must be able to work in parallel without merge conflicts, without waiting on each other, and without breaking each other's work.** The product is a public open-source tool (cross-platform installers and onboarding matter).

This plan covers only the scaffolding, the shared foundations, and the planning docs. Features get built afterwards by the three owners.

## Approach: split by part of the product (each owner has whole features)
Chosen because it meets the no-conflict condition. Each person owns whole features (screens + agents + tools + DB tables) inside their own folders, so almost every change stays in one owner's folders.
- *Rejected: split by layer* (UI / agents / data): every feature needs all three people, which means constant waiting and edits to the same files.
- *Rejected: split by pipeline step*: the workload is badly uneven.

### Ownership
| Owner | Area | Package(s) |
|---|---|---|
| **P1 (you)** | Platform: Electron shell, preload/IPC, background worker, job queue, approvals, retries/limits, live progress, DB core, key vault, model settings, audit log, shared UI kit, CI/installers/updater. Later: experiments (Docker, uv, sandbox, experiment agent). | `apps/desktop`, `packages/core`, `packages/ui`, `packages/feature-experiments` |
| **P2** | Literature: 8 sources, paper search, citation chase, PDF processing (Docling bridge, PDF.js fallback, hidden-text check), embeddings, reranker, library search, planner, research agents, screening ranker + agent, evidence table | `packages/feature-literature` |
| **P3** | Ideas + Writing: gap finder, idea debate, TipTap editor, drafting agent, all 6 checks, verify tool, mock reviewers, Pandoc/BibTeX/CSL export, Zotero | `packages/feature-ideas`, `packages/feature-writing` |
| **All 3** | Shared contracts | `packages/contracts` |

`feature-ideas` is a separate package, so it can move to P2 later just by changing CODEOWNERS, with no files moved.

## The five rules that prevent conflicts
1. **Contracts first, frozen.** All Zod schemas and the interfaces between areas live in `packages/contracts`, written fully during scaffolding. Changing one requires a PR approved by both other owners (checked by the `ownership` status), and the change should only add things, never rename or remove.
2. **No central files to edit.** Each feature package exports one `FeatureModule` (worker side) and one `FeatureUI` (renderer side). Each one bundles its own tables, migrations, job handlers, tools, routes and nav items. `apps/desktop/src/modules.worker.ts` and `apps/desktop/src/modules.ui.ts` list all four modules **once, during scaffolding**, as stubs. After that, nobody edits them.
3. **Feature packages never import each other.** Cross-area reads go through "ports" (interfaces in contracts), for example:
   - `PassagesPort` (getPassage, searchPassages): provided by literature, used by writing and ideas
   - `PapersPort`: provided by literature
   - `EvidencePort`: provided by literature, used by ideas
   - `RunsPort`: provided by experiments, used by writing
   - `SearchPort` (searchPapers) and `EmbedPort` (embed): provided by literature, used by ideas (novelty checker) and writing (similarity)

   - `IdeasPort` (getChosenGap, listGaps): provided by ideas, used by writing and experiments

   Core connects the ports at startup. `@libre/contracts/testing` ships **fake ports + fixture data**, so P3 can build the claim checker before P2's library search exists. Enforced by `scripts/check-boundaries.mjs`, which `pnpm lint` runs, so CI fails on a violation.
4. **The database is split by owner.** Table names are prefixed (`core_`, `lit_`, `idea_`, `wr_`, `exp_`). Each package has its own `src/db/schema.ts`, its own `drizzle.config.ts` and its own migrations folder, with a separate migrations-tracking table (`__drizzle_migrations_<module>`). This removes the shared `_journal.json` conflict. There are no foreign keys across areas: references are IDs only, checked by the checks.
5. **Repo hygiene.**
   - Biome formats code automatically before every commit (lefthook), so there are no whitespace or formatting diffs.
   - The packages that M1 needs are installed in the right package during scaffolding, with shared versions in a pnpm catalog, so changes to `pnpm-lock.yaml` are rare. If it does conflict, take `main`'s version of the lockfile and run `pnpm install`.
   - Short-lived branches `p1/…`, `p2/…`, `p3/…`, squash-merged and rebased on `main` daily. CI and the `ownership` check must pass. Your own folder needs no approval, someone else's folder needs its owner, and `packages/contracts` needs both other people.

## Repo layout (created by scaffolding)
```
apps/desktop/                 P1  electron-vite app
  src/main/                   window, auto-updater, key vault (safeStorage), spawns worker
  src/preload/                typed IPC bridge (channel types from contracts)
  src/worker/                 utilityProcess: job runner, loads FeatureModules
  src/renderer/               React shell: layout, router, settings, approvals inbox; mounts FeatureUIs
  src/modules.worker.ts       lists the 4 worker modules (written once)
  src/modules.ui.ts           lists the 4 UI modules (written once)
packages/contracts/           ALL Zod schemas, IDs, ports, FeatureModule/FeatureUI types, IPC types; /testing fakes+fixtures
packages/core/                P1  db open + sqlite-vec + per-module migrate, job queue, approvals, retries/limits,
                                  audit log, model registry (AI SDK + OpenAI-compatible + fake model), context assembler, logger
packages/ui/                  P1  shared React components + design tokens
packages/feature-literature/  P2  src/{db,sources,ingest,tools,agents,screens}/, worker.ts, renderer.tsx
packages/feature-ideas/       P3  src/{db,agents,screens}/, worker.ts, renderer.tsx
packages/feature-writing/     P3  src/{db,editor,checks,tools,agents,export,screens}/, worker.ts, renderer.tsx
packages/feature-experiments/ P1  src/{db,sandbox,agents,screens}/, worker.ts, renderer.tsx
docs/
  architecture.md             PDF content as text
  superpowers/specs/2026-12-01-team-split-design.md   this design
  team/ownership.md           who owns what, + how to move ownership
  team/workflow.md            branches, PRs, contract changes, migrations, lockfile, daily rebase
  team/contracts.md           every schema + port, who provides/consumes it
  team/setup.md               install, per-system toolchain, commands
  team/writing-jobs.md        rules for job handlers
  team/queries-and-screens.md how screens read data
  plan/roadmap.md             milestones + integration checkpoints
  plan/00-setup.md  plan/p1-platform.md  plan/p2-literature.md  plan/p3-ideas-writing.md   (one file per person)
                              per-area: scope, tasks in order, acceptance criteria, ports provided/consumed
.github/CODEOWNERS  .github/pull_request_template.md  .github/workflows/{ci.yml,release.yml,ownership.yml}
scripts/check-boundaries.mjs  scripts/check-ownership.mjs
CLAUDE.md                     ownership + rules 1–5, so teammates' AI assistants stay in their folders
biome.json  lefthook.yml  tsconfig.base.json  pnpm-workspace.yaml  .editorconfig  .gitattributes  .nvmrc
```

## Contracts to define up front (from the PDF)
- **Project & approvals:** Project, ResearchBrief, SubQuestion, SearchQuery, Job (status, checkpoint), Approval, AuditEntry, ModelAssignment (per agent)
- **Literature:** Paper, PaperId rules (DOI → arXiv/PMID → title+year+first author), Passage (with page/bbox for PDF.js), Citation, SearchLogEntry, ScreeningDecision, EvidenceCell (linked to passageId)
- **Ideas:** Gap, DebateArgument / ArgumentMap
- **Experiments:** ExperimentSetup (locked dataset/eval/metric), Run
- **Writing:** Claim (passageIds, runIds, status), ManuscriptSection + Version, CheckResult, Review
- Each agent's input/output schema
- `FeatureModule` / `FeatureUI` / `ToolDef` / `JobHandler` interfaces, the ports, and IPC channel types

## Walking skeleton (P1 builds this during scaffolding, before the split starts)
The minimum needed so P2 and P3 aren't blocked on day one:
- `pnpm dev` opens the Electron window, and the renderer shows nav entries from all 4 stub FeatureUIs.
- The worker (utilityProcess) starts and loads all 4 FeatureModules. Opening a project creates the SQLite file and runs core migrations plus each module's migrations (each stub has one table).
- A demo job in each stub module: enqueue → progress streams to the UI → pauses on an approval → resumes after "approve" → writes an audit entry.
- The model registry has a **fake model** for tests and for working offline. The key vault can store and test one real key.
- CI on all 3 OSes runs install, typecheck, lint, test and build. A release workflow builds unsigned installers when a tag is pushed.

## Implementation order (this session, after approval)
1. Write the design doc to `docs/superpowers/specs/2026-12-01-team-split-design.md` and commit it.
2. Invoke superpowers:writing-plans to turn steps 3–7 into a detailed task plan.
3. Root tooling: pnpm workspace, tsconfig base, Biome, lefthook, Vitest, .gitattributes, .nvmrc.
4. `packages/contracts` (full schemas + ports + fakes/fixtures).
5. `packages/core` + `apps/desktop` walking skeleton + 4 stub feature packages (with their known dependencies preinstalled).
6. `.github` (CODEOWNERS with placeholder handles `@P2-handle` / `@P3-handle` for you to fill in, CI, release, PR template).
7. Docs: architecture, ownership, workflow, contracts, roadmap, the 4 area plans, CLAUDE.md.

## Verification
- `pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass locally (Linux) and in CI.
- `pnpm dev`: the window opens, and each module's demo job runs end to end (progress → approval → resume → audit entry visible).
- **Conflict drill:** make two branches. One adds a table + migration + screen + job in `feature-literature`; the other does the same in `feature-writing`. Merge both into `main` → zero conflicts, and the app runs with both.
- The import rule fails CI if `feature-writing` imports from `feature-literature`.
- Writing-side test uses the fake `PassagesPort` from `contracts/testing` and passes without literature code.

## Left to the builders (per-area plans list these as their own decisions)
Prompts, source-specific API quirks, the screening ranker algorithm, the TipTap extension design, similarity thresholds, venue template data, and Docker install flow per OS (Linux distros need a manual-install fallback).
