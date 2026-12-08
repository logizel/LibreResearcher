# Contracts

`packages/contracts` is the package every area builds on. It holds every shared data shape, the interfaces between areas, and fake data for testing. Import it as `@libre/contracts`. Fakes come from `@libre/contracts/testing`.

**Changing it:** prefer adding to renaming or removing. See [workflow.md](workflow.md#changing-a-contract).

Source files are in [`packages/contracts/src/`](../../packages/contracts/src/index.ts). When this page and the code disagree, the code is right. Please fix this page.

## Ports

A **port** is how one area reads another area's data without importing its code. Core connects the ports when a project opens. All seven are in [`ports.ts`](../../packages/contracts/src/ports.ts).

| Port | Methods | Provided by | Used by | Status today |
|---|---|---|---|---|
| `PassagesPort` | `getPassage(id)`, `searchPassages({ text, limit?, paperIds? })`, optional `listPassages({ paperIds?, limit? })` | literature | writing (claim checks, drafting), ideas | real |
| `PapersPort` | `getPaper(id)`, `listPapers({ included? })`, optional `getBrief()` and `listSearchLog()` | literature | writing (references, DOI check, statements) | real |
| `EvidencePort` | `getConfirmedTable()` | literature | ideas (gap finder), writing (drafting) | real |
| `SearchPort` | `searchPapers({ text, yearFrom?, yearTo?, limit? })` | literature | ideas (novelty checker in the idea debate) | real |
| `EmbedPort` | `embed(texts)` | literature | writing (similarity check) | real |
| `IdeasPort` | `getChosenGap()`, `listGaps()` | ideas | writing, experiments | real |
| `RunsPort` | `getRun(id)`, `listRuns()` | experiments | writing (numbers check, drafting) | real |

Details that matter:

- `searchPassages` gives `[]` for blank text, and keeps `limit` to 8–15 (12 if left out). To read every passage of some papers, use `listPassages` (optional, so check it exists: `ports.passages.listPassages?.(...)`).

- Passages flagged `hiddenTextFlag` are **never** returned by a `PassagesPort`. `getPassage` gives `null` for them. This is how flagged text stays hidden from agents. If a screen needs to show hidden text to the researcher, the literature area adds a separate accessor.
- A module provides ports by returning them from `providePorts(ctx)` in its `FeatureModule`. `ctx` has `db`, `models`, `projectDir`, `dataDir`, `settings` and `secret(id)`. Two modules providing the same port is an error when the project opens.
- A port that **nobody** provides rejects every call with `PortUnavailableError`.
- With `LR_FAKE_PORTS=1`, **every** port is a fake. The modules' own ports are not even built. See [workflow.md](workflow.md#working-without-api-keys).
- In tests, use `createFakePorts()` from `@libre/contracts/testing`. Pass overrides for single ports: `createFakePorts({ runs: myRuns })`.

## Fake data (`@libre/contracts/testing`)

- `createFakePorts(overrides?)` returns in-memory ports for all of them, backed by `fixtures`. Text search is a simple substring match and `embed` is a hash, so results are deterministic but not meaningful.
- `fixtures` holds a few papers, passages (one with `hiddenTextFlag`), evidence cells, screening decisions, runs and gaps (the first gap is the chosen one), with fixed ids.

## Schemas, by file

Each schema is a Zod object with a matching TypeScript type of the same name without `Schema`.

| File | What is in it |
|---|---|
| [`ids.ts`](../../packages/contracts/src/ids.ts) | Branded ids `<prefix>_<uuid>`: `ProjectId`, `PaperId`, `PassageId`, `ClaimId`, `RunId`, `JobId`, `ApprovalId`, `GapId`, `SectionId`, with a `*IdSchema` each. `newId(prefix)` makes one (it returns a plain string: check it with the matching schema) |
| [`project.ts`](../../packages/contracts/src/project.ts) | `Project`, `ResearchBrief`, `SubQuestion`, `SearchQuery` |
| [`literature.ts`](../../packages/contracts/src/literature.ts) | `SourceId` (the 8 sources), `Paper`, `Passage` (with `page`, `bbox`, `hiddenTextFlag`), `PassageHit`, `Citation`, `SearchLogEntry`, `ScreeningDecision`, `EvidenceCell`, `SOURCE_LABELS` (how screens name each source), and the function `paperDedupKey()` for merging duplicates |
| [`ideas.ts`](../../packages/contracts/src/ideas.ts) | `Gap`, `DebateArgument`, `ArgumentMap` |
| [`experiments.ts`](../../packages/contracts/src/experiments.ts) | `ExperimentSetup` (locked dataset, evaluation and metric), `Run` |
| [`writing.ts`](../../packages/contracts/src/writing.ts) | `Claim`, `ManuscriptSection`, `SectionVersion`, `CheckResult`, `Review` |
| [`platform.ts`](../../packages/contracts/src/platform.ts) | `AgentId` (nine ids: the eight agents plus `claimChecker`), `ProviderConfig`, `ModelRef`, `ModelAssignment`, `ModelAssignments` (provider list plus model per agent, with the "two families" rule), `AGENT_LABELS`, `Job`, `JobStatus`, `ApprovalKind`, `Approval`, `AuditEntry` |
| [`agents.ts`](../../packages/contracts/src/agents.ts) | An input and output schema for each agent: `PlannerInput`/`PlannerOutput`, `ResearchInput`/`ResearchOutput`, `ScreeningInput`/`ScreeningOutput`, `GapFinderInput`/`GapFinderOutput`, `IdeaDebateInput`/`IdeaDebateOutput`, `ExperimentInput`/`ExperimentOutput`, `DraftingInput`/`DraftingOutput`, `MockReviewerInput`/`MockReviewerOutput`, `ClaimCheckerInput`/`ClaimCheckerOutput` |
| [`jobs.ts`](../../packages/contracts/src/jobs.ts) | `sharedJobs` and `sharedJob()`: jobs that one area starts in another. See below |
| [`sources.ts`](../../packages/contracts/src/sources.ts) | `SecretId` (source keys) and `AppSettings` (other settings), with their labels (`SECRET_LABELS`, `APP_SETTING_LABELS`) and help texts with a link (`SECRET_HELP`, `APP_SETTING_HELP`) on the Settings screen |
| [`progress.ts`](../../packages/contracts/src/progress.ts) | `ProgressData`: what a job may put in `ctx.progress(message, data)` (`source`, `paper`, `experiment`, `done`, `total`, and `draft` for an answer that streams in), so the Jobs screen shows it |
| [`channels.ts`](../../packages/contracts/src/channels.ts) | Plain lists of all channels, for the preload. Also `@libre/contracts/channels` |
| [`api.ts`](../../packages/contracts/src/api.ts) | `LibreApi`, the type of `window.libre` |
| [`ipc.ts`](../../packages/contracts/src/ipc.ts) | Messages between the window and the app: see below |
| [`module.ts`](../../packages/contracts/src/module.ts) | See below |
| [`ports.ts`](../../packages/contracts/src/ports.ts) | The ports above, `Ports`, `PortUnavailableError` |
| [`routes.ts`](../../packages/contracts/src/routes.ts) | `appRoutes.paper(paperId, passageId?)` gives `/literature/paper/<id>?passage=<id>`. Use it to link into another area's screen without importing it |

Approval kinds: `plan`, `screened_papers`, `chosen_gap`, `experiment_setup`, `submission`, `generic`.

Job statuses: `queued`, `running`, `waiting_approval`, `succeeded`, `failed`, `cancelled`.

## Module, job and query types

[`module.ts`](../../packages/contracts/src/module.ts) is what each feature package implements.

| Type | Side | What it is |
|---|---|---|
| `FeatureModule` | worker | `id`, `tablePrefix`, `jobs`, optional `queries`, `tools(ctx)` and `providePorts(ctx)`. Exported from `src/worker.ts` |
| `FeatureUI` | window | `id`, `nav` entries, `routes`, optional `demo` (a "Run demo" button on the Jobs screen), optional `approvals` (a view per approval kind, which the Assistant and the Inbox show for the module's own jobs; it gets `approval`, `onRespond` and `open`). Exported from `src/renderer.tsx` |
| `JobHandler<I>` | worker | `type`, an input schema, optional `limits`, and `run(ctx, input)`. Rules: [writing-jobs.md](writing-jobs.md) |
| `QueryHandler<I>` | worker | An input schema, optional `maxMs`, and `run(ctx, input)`. Rules: [queries-and-screens.md](queries-and-screens.md) |
| `ModelRegistry` | worker | `forAgent(agentId)` returns `{ ref, model }[]` |
| `ApprovalOutcome<T>` | worker | `approved` or `edited` with a `value`, or `rejected` with an optional `reason` |
| `ModuleId` | both | `literature`, `ideas`, `writing`, `experiments`. (`test` is the app's own test module. It never exists in an installed app) |

What worker code can use:

| Member | Job | Query | Tool | `providePorts` | What it is |
|---|---|---|---|---|---|
| `db` | yes | yes | yes | yes | The project's database. Works while the project is open, also after a job's run has ended |
| `models` | yes | yes | yes | yes | The model registry |
| `projectDir` | yes | yes | yes | yes | The project's folder |
| `dataDir` | yes | yes | yes | yes | The app's own folder, shared by all projects, for downloaded models and tools |
| `settings`, `secret(id)` | yes | yes | yes | yes | See [source keys](queries-and-screens.md#source-keys-and-settings) |
| `ports` | yes | yes | yes | | Other areas' data |
| `signal` | yes | yes | yes | | Aborted when the work must stop |
| `audit(entry)` | yes | yes | yes | | Writes to the audit log |
| `dataChanged(topic?)` | yes | yes | | | Tells open screens to load again |
| `jobId`, `step()` | yes | | yes | | |
| `enqueue(key, request)` | yes | | | | Starts another job. See [writing-jobs.md](writing-jobs.md#starting-another-job) |
| `progress`, `getCheckpoint`, `checkpoint`, `approval` | yes | | | | See [writing-jobs.md](writing-jobs.md) |
| `readFile(path)` | | yes | | | Reads a file inside the project folder. Jobs use `projectDir` |

## Jobs that one area starts in another

Their names and inputs are in [`jobs.ts`](../../packages/contracts/src/jobs.ts). The area that runs the job uses exactly this `type` for the handler, and the schema from `sharedJobs[...]` itself, not a copy: `input: sharedJobs['literature.plan'].input`. The job runner refuses to start otherwise, and a desktop test fails in CI first.

| Type | Runs in | Input | Started by |
|---|---|---|---|
| `literature.plan` | literature | `PlannerInput` | onboarding (desktop) |
| `literature.research` | literature | `ResearchInput` | mock reviewers (writing) |
| `experiments.experiment` | experiments | `{ gapId, request? }` | mock reviewers (writing) |
| `writing.draft` | writing | `{ gapId, request? }` | other areas, once there is a chosen gap |
| `literature.importPapers` | literature | `{ papers, origin }` (paper records without id and sources, 1–1000) | Zotero import (writing) |
| `ideas.findGaps` | ideas | `{ request? }` | the Ideas screen, other areas |

`sharedJob('writing.draft', { gapId })` makes the request. A wrong name or input does not compile. Until the area has built the handler, the new job is stored and then fails with "not available yet". The one who asked is not affected.

## Messages between the window and the app (IPC)

[`ipc.ts`](../../packages/contracts/src/ipc.ts) lists them all. The window can only use these. Each request is checked against its schema before it is handled.

Requests (`IpcInvoke`):

| Group | Channels |
|---|---|
| Projects | `project:create`, `project:open`, `project:pickDir`, `project:recent`, `project:current` |
| Jobs | `jobs:enqueue`, `jobs:list`, `jobs:cancel`, `jobs:progressLog` (the newest progress of each job, for a window that loads again) |
| Approvals | `approvals:list`, `approvals:respond` |
| Audit | `audit:list` |
| A module's queries | `feature:call { module, name, input }` |
| Keys | `keys:set`, `keys:test`, `keys:models`, `keys:status` |
| Source keys | `secrets:set`, `secrets:delete`, `secrets:status` |
| Settings | `settings:get`, `settings:set` |

Events pushed to the window (`IpcEvents`): `project:changed` (also when no project is open any more, with the reason), `jobs:updated`, `jobs:progress`, `approvals:created`, `approvals:updated`, `data:changed { module, topic? }`.

A channel that is in the contract but not handled yet answers "not available yet".

`Settings` (what `settings:get` and `settings:set` carry) holds providers, a model per agent, `app` (the `AppSettings`) and `jobConcurrency`, how many jobs run at the same time (1 to `MAX_JOB_CONCURRENCY`, `DEFAULT_JOB_CONCURRENCY` when left out). A `settings:set` without `app` or `jobConcurrency` keeps what is stored.

The window never receives an API key or source key. `keys:status` and `secrets:status` say only whether a key is stored. `keys:set` and `secrets:set` ask the researcher to confirm first when the system has no real key encryption.

## What belongs in contracts, and what does not

In: a shape that two areas share, or that crosses the window/worker boundary. Out: anything one area uses alone. Keep that in your own package and move it here only when a second area needs it.

`PauseForApproval` and other runner internals live in `@libre/core`, not here. Handlers never need them.
