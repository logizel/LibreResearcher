# P1: Platform and Experiments

You build the app everyone's work lives inside: the window, the background worker, settings and keys, releases. Later you also build the experiment sandbox.

## You own (only edit these)

`apps/desktop/`, `packages/core/`, `packages/ui/`, `packages/feature-experiments/`, `.github/`

Also yours by default: the root files, `docs/` (except the P2 and P3 plan files) and `scripts/`.

Shared: `packages/contracts/`. Changes there must only add things, never rename or remove, and need both other people's approval.

In your own folders you need no approval to merge. See [workflow](../team/workflow.md#who-must-approve-a-pull-request).

## Start here

```bash
git clone <repository-url> && cd LibreResearcher
pnpm install                                # also builds better-sqlite3 for Electron: see docs/team/setup.md
pnpm dev                                    # the app with everyone's real code
pnpm dev:fake                               # fake models and fake ports: no API keys, no teammates' code
pnpm lint && pnpm typecheck && pnpm test    # must pass before every PR
```

Read `CLAUDE.md`, [workflow](../team/workflow.md), [writing-jobs](../team/writing-jobs.md) and the [roadmap](roadmap.md).

**Your one-time GitHub steps** (push, merge, replace the CODEOWNERS placeholders, protect `main`, invite the others) are in [workflow.md](../team/workflow.md#one-time-github-setup-p1-in-this-order). Do them before the others start.

## What the setup already built (do not rebuild)

| Where | What exists |
|---|---|
| `apps/desktop/src/main/` | The window (context isolation and sandbox on), the worker host (restarts the worker once after a crash), IPC routing with request checks, settings file, key vault on Electron `safeStorage`, auto-updater (runs only when packaged) |
| `apps/desktop/src/preload/index.ts` | `window.libre.invoke(channel, arg)` and `window.libre.on(channel, callback)`, limited to the channels in `packages/contracts/src/ipc.ts` |
| `apps/desktop/src/worker/` | The worker process: opens a project, runs migrations for core and every module, wires ports, runs the job runner, fetches the keys it needs from main |
| `apps/desktop/src/renderer/` | Screens: Projects, Jobs (live progress, audit log, a "Run demo" button per module, cancel), Approvals, Settings (providers, a model per agent, keys with a Test button, weak-storage warning, privacy note) |
| `apps/desktop/src/modules.worker.ts`, `modules.ui.ts` | The lists of the four feature modules. **Written once. Nobody edits them.** |
| `apps/desktop/e2e/smoke.spec.ts` | Four end-to-end tests (demo job, locked-down page, weak key confirmation, worker crash) |
| `packages/core` | `openProject`, per-module migrations, `createJobRunner`, approvals, `listAudit`/`writeAudit`, `createModelRegistry`, `createFakeModel`, `testProviderKey`, `createKeyVault`, key redaction, `wirePorts`, `assembleContext` |
| `packages/ui` | `AppShell`, `ApprovalCard`, `Button`, `ProgressLog`, design tokens |
| `.github/` | CI on three systems, the ownership check, tagged release builds into a draft release, PR template, CODEOWNERS |

Entry points to know: `apps/desktop/src/main/index.ts`, `apps/desktop/src/worker/index.ts`, `apps/desktop/src/renderer/App.tsx`, `packages/core/src/index.ts`.

## What you give others

| Thing | Used by | When |
|---|---|---|
| Job runner, approvals, audit log, model registry, key vault (`@libre/core`) | P2, P3 | Already there |
| Shared UI kit (`@libre/ui`) | P2, P3 | Already there. Add components when asked. |
| `ensurePython(): Promise<{ python: string }>` and `runPython(args, opts): Promise<{ code, stdout, stderr }>` in core | P2 (Docling) | **M1, first task** |
| `RunsPort` (real) | P3 (numbers check, drafting) | M3 |

## What you get from others

Nothing. Your work never waits on P2 or P3.

## Fix these first

Known problems from the build. Check each against the code before you start, in case it was fixed since:

- [ ] **`hasProject` in `packages/core/src/db/open.ts`** reads every column of `core_project` before migrations run. The next column added to `core_project` would make older projects unopenable. Change it to select only `1`.
- [ ] **Pending approvals stay open** when a job fails by hitting its time limit or when crash recovery runs out of attempts. Cancelling a job closes its approvals; failing does not.
- [ ] **macOS build is for the runner's chip only** (no Intel build), and the first dmg must be tested on a real Mac.
- [ ] `busy_timeout` is not set on the database connection.

## PDF components covered here

Every box of the requirements diagram is in exactly one person's file. These are yours. Section numbers are from [architecture.md](../architecture.md).

| Component | Section | Status and what remains |
|---|---|---|
| Electron | 1 | Shell, worker and updater exist. Remaining: signing, a real update test (M1, M4) |
| React + Vite | 1 | Shell and four core screens exist. Remaining: onboarding, scholarly-source settings, parallel-job UI (M1) |
| Drizzle ORM | 1 | Core schema and migrations exist. Each package owns its own |
| Zod | 1 | All schemas are in `packages/contracts` (shared) |
| Vercel AI SDK | 1 | `ai` v7 is wired in the model registry. Providers: OpenAI, Anthropic, Google, OpenAI-compatible |
| Key vault | 1 | Exists. Remaining: tryout on real keyrings (macOS, Windows, GNOME, KWallet) |
| AI SDK providers | 3 | Exists. Remaining: tryout against real providers |
| OpenAI-compatible | 3 | Exists (server address and key). Remaining: tryout against a real server |
| Job queue | 4 | Exists, with crash recovery. Remaining: parallel jobs with a concurrency setting (M1) |
| Approvals | 4 | Exists (approve, edit as JSON, reject). Remaining: nicer editing per approval kind as features need it |
| Retries + limits | 4 | Exists (3 attempts, 200 steps per job, 30 minutes per run) |
| Live progress | 4 | Exists as a log per job. Remaining: richer display (which source, which paper) once features send it (M1) |
| Docker | 5 | Not started (M3) |
| uv + Python | 5 | Not started. **First task of M1**, because P2 needs it |
| Sandbox rules | 5 | Not started (M3) |
| Experiment | 6 (agent 6) | Not started (M3) |
| SQLite | 11 | Exists: one `project.sqlite` per project |
| sqlite-vec | 11 | Loaded when a project opens. P2 fills it with vectors |
| Project folder | 11 | Exists: `project.sqlite`, `pdfs/`, `experiments/` |
| Audit log | 11 | Exists (`core_audit`, `listAudit`). The runner also audits approvals and cancels |
| GitHub Actions | 12 | CI, ownership and release workflows exist. None has run on GitHub yet |
| GitHub Releases | 12 | Release workflow builds a draft. First real release is v0.1.0 (M1) |
| Container registry | 12 | Not started. Used by the experiment image (M3) |

## M1: v0.1 release (literature review)

- [ ] **Python bootstrap.** Download `uv` into the app's data folder on first use, then use it to install a pinned Python and run scripts, with a progress bar. No admin rights. *Do this first, because P2 needs it for Docling.* Offer `ensurePython()` and `runPython()` from `@libre/core`.
- [ ] **Model settings.** Providers, a model per agent, a Test button, and the "two families for the claim checker" note are **already done**. Left: make adding a key test it automatically, and polish.
- [ ] **Scholarly-source settings.** CORE API key (stored in the vault), Unpaywall email, optional Semantic Scholar key.
- [ ] **First-run onboarding.** Add a key, create a project (topic, venue, time window), and the planner starts.
- [ ] **Parallel jobs.** Research agents (one per sub-question) run in parallel, with a concurrency limit setting. The runner today runs one job at a time.
- [ ] **Live progress.** Show which source, which paper, which experiment, per job.
- [ ] **Auto-update** from GitHub Releases. Tag `v0.1.0`. Test it on a real published release.

## M2: integration

- [ ] Run the integration checkpoint (see the [roadmap](roadmap.md)): the full app without fakes, and extend `apps/desktop/e2e/smoke.spec.ts`.

## M3: experiments (`packages/feature-experiments`)

- [ ] **Docker.** Detect it. If missing, on Windows and macOS download the official installer and launch it (one admin prompt; Windows may need a restart, then continue automatically). On Linux, show a manual-install screen with instructions per distribution.
- [ ] **Experiment image** from GitHub's container registry, pulled on the first run.
- [ ] **uv and Python per experiment.** Exact versions recorded on every `Run` (`pythonVersion`, `packages`).
- [ ] **Sandbox rules.** No network unless allowed; time and memory limit per run. The **dataset, evaluation code and metric are locked** (hashes in `ExperimentSetup`). The agent can only change the method.
- [ ] **Experiment agent (agent 6).** Proposes method changes, runs them, keeps or discards each one, and logs every run. The researcher approves the setup (`approval kind: 'experiment_setup'`). Use `ExperimentInput` and `ExperimentOutput` from contracts.
- [ ] **Real `RunsPort`.** Replace the fake in `experimentsModule.providePorts` (`packages/feature-experiments/src/worker.ts`, marked `TODO(P1)`) with your `exp_` tables.
- [ ] Screen: experiment log (runs, metrics, kept or discarded).
- [ ] Limits shown in the UI: no GPU in Docker on macOS; large experiments may need a GPU the laptop lacks.

## M4: final release

- [ ] Signing: SignPath Foundation (free Windows signing for qualifying open-source projects). macOS needs a paid Apple account, and auto-update on macOS needs signing. Unsigned installers work but warn.
- [ ] An Intel macOS build, if wanted.
- [ ] Final integration checkpoint and release.

## Decisions left to you

Concurrency limits, the uv and Python pin, Docker install steps per system, the experiment image contents, the onboarding design.

## How to work a milestone

Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p1-platform.md."* Review the plan, build it on a branch `p1/<topic>`, open a PR.
