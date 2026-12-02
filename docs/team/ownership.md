# Who owns what

Three people build LibreResearcher. Each one owns whole features, with their screens, agents, tools and database tables, inside their own folders. That is why we rarely touch the same files.

| Owner | Area | Folders |
|---|---|---|
| **P1** | **Platform.** The Electron shell, preload and IPC, background worker, job queue, approvals, retries and limits, live progress, database core, key vault, model settings, audit log, shared UI kit, CI, installers and updater. **Later:** experiments (Docker, uv, sandbox, experiment agent). | `apps/desktop`, `packages/core`, `packages/ui`, `packages/feature-experiments`, `.github` |
| **P2** | **Literature.** The 8 sources, paper search, citation chase, PDF processing (Docling, PDF.js fallback, hidden-text check), embeddings, reranker, library search, planner, research agents, screening ranker and agent, evidence table, PDF viewer. | `packages/feature-literature` |
| **P3** | **Ideas and writing.** Gap finder, idea debate, TipTap editor, drafting agent, all six checks, verify tool, mock reviewers, Pandoc and BibTeX/CSL export, Zotero. | `packages/feature-ideas`, `packages/feature-writing` |
| **All three** | **Shared contracts.** | `packages/contracts` |

Each person's plan is in [plan/p1-platform.md](../plan/p1-platform.md), [plan/p2-literature.md](../plan/p2-literature.md) and [plan/p3-ideas-writing.md](../plan/p3-ideas-writing.md).

## Files that are not in those folders

The source of truth is `.github/CODEOWNERS`. In short:

- **Everything not listed belongs to P1.** That includes the root files (`package.json`, `README.md`, `CLAUDE.md`, `biome.json`), `docs/` (except the two plan files below) and `scripts/`.
- `docs/plan/p2-literature.md` belongs to P2. `docs/plan/p3-ideas-writing.md` belongs to P3.
- `pnpm-lock.yaml` has **no owner**. Adding a dependency in your own package changes the lockfile, and that must not need P1.

So if P2 wants a change to `docs/architecture.md`, or P3 wants a new root script, they ask P1 (the PR needs P1's approval).

## What approval is needed

| Your PR touches | Approval |
|---|---|
| Your own folders | none |
| Someone else's folders | that owner |
| `packages/contracts` | both other people |

This is checked by the `ownership` status, not by GitHub's own code-owner review. Details and the reasons: [workflow.md](workflow.md#who-must-approve-a-pull-request).

## Moving a package to another owner

The packages are separate, so a package can change hands without moving any file.

1. Edit **only** `.github/CODEOWNERS`: change the owner on that package's line.
2. Open a PR. `.github/` is P1's folder, so P1 opens the PR, or approves it if someone else does. The people involved should agree in the PR first.
3. Optionally update the tables in this page, in `CLAUDE.md` and in the plan files, so the text matches.

The ownership check always reads `CODEOWNERS` from `main`, so the change takes effect once it is merged.

### The swing item: `feature-ideas`

The idea finder and the idea debate (`packages/feature-ideas`) are small next to literature. If P2 has spare time, or P3 is overloaded, `feature-ideas` can move to P2. That is a one-line change in `CODEOWNERS`. Nothing else changes, because `feature-ideas` only talks to the rest through ports and contracts.

## One rule for everyone

Only edit files in your own folders. If you need a change somewhere else, ask the owner, or open a PR they approve. Never add a dependency from one feature package to another.
