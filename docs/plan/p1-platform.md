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
| `apps/desktop/src/renderer/` | Screens: Projects, Jobs (live progress, audit log, a "Run demo" button for each module that declares one, cancel), Approvals, Settings (providers, a model per agent, keys with a Test button, source keys and the Unpaywall email, weak-storage warning, privacy note) |
| `apps/desktop/src/modules.worker.ts`, `modules.ui.ts` | The lists of the four feature modules. **Written once. Nobody edits them.** |
| `apps/desktop/testing/` | The app's own test module (jobs, queries, a table) for desktop tests and the e2e. Loaded with `LR_TEST_MODULE=1`, never in a packaged app. Use it instead of any area's jobs |
| `apps/desktop/e2e/smoke.spec.ts` | End-to-end tests of the platform (demo job, every screen, feature calls, real ports, locked-down page, no file access, weak key confirmation, worker crash). It finds links by address, so labels can change |
| `packages/core` | `openProject`, per-module migrations, `createJobRunner`, approvals, `listAudit`/`writeAudit`, `createQueryRunner`, `readProjectFile`, `createModelRegistry`, `createFakeModel`, `testProviderKey`, `createKeyVault`, key redaction, `wirePorts`, `assembleContext` |
| `packages/ui` | `invoke`, `featureCall`, `useFeatureCall`, `useJobs`, `useApprovals`, `AppShell`, `ApprovalCard`, `Button`, `ProgressLog`, design tokens |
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

Known gaps from the setup. Check each against the code before you start, in case it was fixed since:

- [x] **M1, do this first (security; must be done before experiments at M3): reading project files.** `packages/core/src/db/projectFiles.ts` checks the path, then opens the file. If a program swaps the file for a link in between, a file outside the project is read. Open the file once, check that the opened file is inside the project, and read from that handle. Add a test. The interface does not change. *Done: the file is opened once and checked through its handle. Linux asks the system where the opened file is; macOS and Windows check that the path still leads to the same file after the open, which leaves a gap of microseconds that Node cannot close there.*
- [x] **M1: query time limit.** `maxMs` of `Infinity`, or above about 24 days, makes a query time out at once (`packages/core/src/queries.ts`). Copy the guard that jobs have in `runner.ts`. *Done: both use `MAX_TIMER_MS` from `src/timers.ts`.*
- [x] **M1: binary replies.** `apps/desktop/src/worker/reply.ts` copies only `Uint8Array`. Another typed array, such as `Float32Array`, may send the larger memory block around it to the window. Copy every typed array. *Done, also `DataView`.*
- [x] **M1: jobs that start jobs.** Nothing limits a job that keeps starting new ones. Add a cap per parent job. Also add tests for enqueue after a cancel, and that failing one job leaves waiting and cleanly stopped jobs alone. *Done: 1000 jobs per job, 10 levels deep (`DEFAULT_CHILD_LIMITS`).*
- [x] **M1: shared job schemas.** Nothing checks that an owner's handler uses the schema from `sharedJobs` in contracts. A mismatch shows only when the app runs. *Done: `checkSharedJobs` in core, run by the job runner and by a desktop test.*
- [x] **M1: two sentences in the docs.** `docs/team/workflow.md` says "rule 6 above", but there are five rules. `README.md` says keys are hidden only in errors; source keys are also removed from what goes through `ctx` and from query answers.
- [ ] **M1: macOS.** The release builds a dmg for each chip (`macos-latest` and `macos-15-intel`). The first dmgs must be tested on a real Mac.
- [ ] **M1: embeddings on Windows and macOS.** The library loads and runs in the packaged Linux app. Check the same in a packaged Windows and macOS app: start a project and import `@huggingface/transformers` in the worker. `electron-builder.yml` leaves out the ONNX Runtime programs of other systems.
- [x] **M1: `sharp` on Linux.** It prints a warning that it may not fit Electron's own libraries. Importing it works. Processing an image was not tried. Text embeddings do not need it. *Checked: encoding works, but **decoding any image (PNG, JPEG, WebP) crashes Electron on Linux** with SIGSEGV, in every Electron process (the worker too). Electron leaks the system glib into the process (sharp's docs, "Electron and Linux"; electron#46323, not fixed). Plain Node is fine. Nothing in the app decodes images; P2's embeddings are text only. `test/sharp.test.ts` checks encoding everywhere and decoding on Windows and macOS. Image models must not run in the app on Linux until Electron fixes it.*
- [ ] **M1: PDF.js with JBIG2 images** (scanned papers) was not tried under our page rules. Text and JPEG 2000 work. Ask P2 for a scanned PDF.
- [x] **M1: heavy work in the worker.** Queries and jobs share one thread, so a long calculation (embeddings of a whole library) holds up every screen. Measure it, and move such work to its own thread or process if needed. *Measured in Electron with the real model: 512 passages took 6.4 s and blocked the thread 92% of the time, in stalls of about 190 ms per batch of 16. `localModelThread` (`@libre/core`) runs transformers.js in its own thread: same total time, 2% of the blocking, longest stall 1 ms. Checked with the packaged Linux app (transformers loads from `app.asar` in the thread). Left for P2: switch `createTransformersEmbedder` and `createTransformersReranker` to it (one `load` option each, see writing-jobs).*
- [ ] **M1: an e2e test that failed once.** "the page is locked down" failed 1 time in 34 runs on the second drill's merged code, and 0 times in 33 runs before the merge. Playwright's message ("Execution context was destroyed") also stands for any error it does not know, so the cause is not known. If it happens again in CI, find out what `app.evaluate` really got. *Done what can be done without a failure: 40 more runs passed. The test now records every navigation of the page and returns main's own error and stack, so the next failure names its cause. An error from `executeJavaScript` while the blocked navigation starts is recorded as a test annotation, not a failure. Close this when CI has run it for a while.*
- [x] **M4: more Electron switches.** *Done: `RunAsNode`, `NODE_OPTIONS` and the inspector are off, and the app loads only from a checked `app.asar`. The updater runs in the main process and the worker is a `utilityProcess`, so neither needs them. Checked on a packaged Linux build with `@electron/fuses read`, and the app starts.*

## PDF components covered here

Every box of the requirements diagram is in exactly one person's file. These are yours. Section numbers are from [architecture.md](../architecture.md).

| Component | Section | Status and what remains |
|---|---|---|
| Electron | 1 | Shell, worker and updater exist. Remaining: signing, a real update test (M1, M4) |
| React + Vite | 1 | Shell, four core screens and the first-run screen exist. Live progress on Jobs |
| Drizzle ORM | 1 | Core schema and migrations exist. Each package owns its own |
| Zod | 1 | All schemas are in `packages/contracts` (shared) |
| Vercel AI SDK | 1 | `ai` v7 is wired in the model registry. Providers: OpenAI, Anthropic, Google, OpenAI-compatible |
| Key vault | 1 | Exists. Remaining: tryout on real keyrings (macOS, Windows, GNOME, KWallet) |
| AI SDK providers | 3 | Exists. Remaining: tryout against real providers |
| OpenAI-compatible | 3 | Exists (server address and key). Remaining: tryout against a real server |
| Job queue | 4 | Exists, with crash recovery and parallel jobs (3 by default, 1 to 8 in Settings) |
| Approvals | 4 | Exists (approve, edit as JSON, reject). Remaining: nicer editing per approval kind as features need it |
| Retries + limits | 4 | Exists (3 attempts, 200 steps per job, 30 minutes per run) |
| Live progress | 4 | Exists as a log per job. Remaining: richer display (which source, which paper) once features send it (M1) |
| Docker | 5 | Detection, the Linux steps and the macOS/Windows installer exist. Remaining: try the installer on a real Mac and Windows computer |
| uv + Python | 5 | The app's own Python (M1) and Python per experiment, in a Docker volume (M3) |
| Sandbox rules | 5 | Exist. Tried in real Docker on Linux |
| Experiment | 6 (agent 6) | Exists: setup approval, locked evaluation, baseline and up to `runs` changes |
| SQLite | 11 | Exists: one `project.sqlite` per project |
| sqlite-vec | 11 | Loaded when a project opens. P2 fills it with vectors |
| Project folder | 11 | Exists: `project.sqlite`, `pdfs/`, `experiments/` |
| Audit log | 11 | Exists (`core_audit`, `listAudit`). The runner also audits approvals and cancels |
| GitHub Actions | 12 | CI, ownership and release workflows exist. None has run on GitHub yet |
| GitHub Releases | 12 | Release workflow builds a draft. First real release is v0.1.0 (M1) |
| Container registry | 12 | `experiment-image.yml` publishes the experiment image. Not run on GitHub yet |

## M1: v0.1 release (literature review)

- [x] **Python bootstrap.** Download `uv` into the app's data folder on first use, then use it to install a pinned Python and run scripts, with a progress bar. No admin rights. *Do this first, because P2 needs it for Docling.* Offer `ensurePython()` and `runPython()` from `@libre/core`. *Done: uv 0.13.12 and Python 3.12.16 in `<dataDir>/python`, one shared environment, plus `installPythonPackages()` for pinned packages. See [writing-jobs](../team/writing-jobs.md#running-python). The real download was tried on Linux x64 only.*
- [x] **Model settings.** Providers, a model per agent, a Test button, and the "two families for the claim checker" note are **already done**. Left: make adding a key test it automatically, and polish. *Done: saving a key tests it at once when a model name is known; otherwise the row says to enter one. A failed test says the key is still saved.*
- [x] **Scholarly-source settings.** The fields, the vault and `ctx.secret` are **already done**. Left: help texts that say where to get each key. *Done: `SECRET_HELP` and `APP_SETTING_HELP` in contracts, shown under each field. Their links open in the browser; main opens only those addresses.*
- [x] **First-run onboarding.** Add a key, create a project (topic, venue, time window), and the planner starts: `invoke('jobs:enqueue', sharedJob('literature.plan', {...}))`. *Done: "Get started" (`/welcome`) opens at the start while the planner has no model with a stored key, or no project was ever opened. Step 1 saves one provider and model for every agent except the claim checker, stores the key and tests it. Step 2 creates a project (or opens one). Every new project, from here or from Projects, starts `literature.plan` (`createProject` in `renderer/setup.ts`). The navigation stays open, so every step can be skipped.*
- [x] **Parallel jobs.** Research agents (one per sub-question) run in parallel, with a concurrency limit setting. *Done: the runner runs up to `concurrency()` jobs at once (oldest first; a job waiting for approval does not count). Settings has "Jobs at the same time" (`jobConcurrency`, 1 to 8, default 3). Still one thread: see [writing-jobs](../team/writing-jobs.md#jobs-run-at-the-same-time).*
- [x] **Live progress.** Show which source, which paper, which experiment, per job. *Done: Jobs shows the newest event of each running job with `ProgressSummary` (`@libre/ui`): message, source, paper, experiment and a "3 of 8" bar, read field by field from `ProgressData`. Areas fill it by passing `data` to `ctx.progress`; P2's jobs send messages only so far. Progress is not stored, so it starts empty after a restart.*
- [ ] **Auto-update** from GitHub Releases. Tag `v0.1.0`. Test it on a real published release. *Built: `startUpdates` in `src/main/updater.ts` checks at the start and every six hours, downloads in the background, and asks "Restart now" or "Later" once per version. The app version is `0.1.0`. Left: tag `v0.1.0` after the literature flow works end to end with a real key, publish the draft, then test the update itself with a later release (it needs two published releases).*

## M2: integration

- [ ] Run the integration checkpoint (see the [roadmap](roadmap.md)): the full app without fakes, and extend the e2e tests. *Built: `e2e/integration.spec.ts` (in CI: real literature data, read by the other areas through the real ports) and `e2e/real.spec.ts` (opt-in: the whole literature flow and a claim check with a real key). It found that the built app could process no paper and that screening could not run on a real library (both fixed), that writing never gets passages from the real port (P3), and that the worker crashes on the first library search of a large project (open). Left: fix that crash, a real-key run that passes end to end, then tag `v0.1.0`. See [m2-checkpoint.md](m2-checkpoint.md).*

## M3: experiments (`packages/feature-experiments`)

- [x] **Docker.** Detect it. If missing, on Windows and macOS download the official installer and launch it (one admin prompt; Windows may need a restart, then continue automatically). On Linux, show a manual-install screen with instructions per distribution. *Done: `experiments.installDocker` checks the signature (Docker's Apple team id; Authenticode with `O=Docker Inc`) before installing, after the researcher accepts Docker's terms on screen. Windows installs per user, so no admin prompt. A restart re-runs the job, which finds Docker installed. Unit-tested with fakes only: **try it on a real Mac and a real Windows computer.***
- [x] **Experiment image** from GitHub's container registry, pulled on the first run. *Done: `image/Dockerfile` (uv only, bases pinned by digest), built locally when the pull fails. `experiment-image.yml` publishes it. Left: the first run on GitHub, then make the package public.*
- [x] **uv and Python per experiment.** Exact versions recorded on every `Run` (`pythonVersion`, `packages`).
- [x] **Sandbox rules.** No network unless allowed; time and memory limit per run. The **dataset, evaluation code and metric are locked** (hashes in `ExperimentSetup`). The agent can only change the method. *Done: see [experiments.md](../experiments.md).*
- [x] **Experiment agent (agent 6).** Proposes method changes, runs them, keeps or discards each one, and logs every run. The researcher approves the setup (`approval kind: 'experiment_setup'`). Use `ExperimentInput` and `ExperimentOutput` from contracts. Other areas start it as `experiments.experiment` (`sharedJobs` in contracts). Read the chosen gap through `ctx.ports.ideas`. *Done, with `ExperimentJobInput` (the shared job's schema); the agent's own prompt and output shapes are in `src/agent.ts`, not the contracts' `ExperimentInput`/`ExperimentOutput`, which nothing uses yet.*
- [x] **Real `RunsPort`.** Replace the fake in `experimentsModule.providePorts` (`packages/feature-experiments/src/worker.ts`, marked `TODO(P1)`) with your `exp_` tables.
- [x] Screen: experiment log (runs, metrics, kept or discarded). *Also each run's diff and log.*
- [x] Limits shown in the UI: no GPU in Docker on macOS; large experiments may need a GPU the laptop lacks.

## M4: final release

- [ ] Signing: SignPath Foundation (free Windows signing for qualifying open-source projects). macOS needs a paid Apple account, and auto-update on macOS needs signing. Unsigned installers work but warn. *The release steps are built and run only when the secrets exist ([team/releases.md](../team/releases.md)). Left: apply to SignPath, get the Apple account, add the secrets.*
- [x] An Intel macOS build. *Done: `macos-15-intel` in `release.yml`. Its dmg is uploaded by itself; `latest-mac.yml` comes from the arm64 build.*
- [ ] Final integration checkpoint and release.

## Decisions left to you

Concurrency limits, the uv and Python pin, Docker install steps per system, the experiment image contents, the onboarding design.

## How to work a milestone

Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p1-platform.md."* Review the plan, build it on a branch `p1/<topic>`, open a PR.
