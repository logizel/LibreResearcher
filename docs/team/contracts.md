# Contracts

`packages/contracts` is the one package all three of us own. It holds every shared data shape, the interfaces between areas, and fake data for testing. Import it as `@libre/contracts`. Fakes come from `@libre/contracts/testing`.

**Changing it:** additive only, and a PR that needs both other owners' approval. See [workflow.md](workflow.md#changing-a-contract).

Source files are in [`packages/contracts/src/`](../../packages/contracts/src/index.ts). When this page and the code disagree, the code is right. Please fix this page.

## Ports

A **port** is how one area reads another area's data without importing its code. Core connects the ports when a project opens. All six are in [`ports.ts`](../../packages/contracts/src/ports.ts).

| Port | Methods | Provided by | Used by | Status today |
|---|---|---|---|---|
| `PassagesPort` | `getPassage(id)`, `searchPassages({ text, limit?, paperIds? })` | P2 (literature) | P3 (claim checks, drafting, ideas) | **fake**, provided by the `feature-literature` stub. Real at M2 |
| `PapersPort` | `getPaper(id)`, `listPapers({ included? })` | P2 | P3 (references, DOI check, similarity) | **fake**, same stub. Real at M2 |
| `EvidencePort` | `getConfirmedTable()` | P2 | P3 (gap finder, drafting) | **fake**, same stub. Real at M2 |
| `SearchPort` | `searchPapers({ text, yearFrom?, yearTo?, limit? })` | P2 | P3 (novelty checker in the idea debate) | **fake**, same stub. Real at M2 |
| `EmbedPort` | `embed(texts)` | P2 | P3 (similarity check) | **fake**, same stub. Real at M2 |
| `RunsPort` | `getRun(id)`, `listRuns()` | P1 (experiments) | P3 (numbers check, drafting) | **fake**, provided by the `feature-experiments` stub. Real at M3 |

No port is real yet. Details that matter:

- Passages flagged `hiddenTextFlag` are **never** returned by a `PassagesPort`. `getPassage` gives `null` for them. This is how flagged text stays hidden from agents. If a screen needs to show hidden text to the researcher, P2 adds a separate accessor.
- A module provides ports by returning them from `providePorts` in its `FeatureModule`. Two modules providing the same port is an error when the project opens.
- A port that **nobody** provides rejects every call with `PortUnavailableError`, unless `LR_FAKE_PORTS=1` is set. See [workflow.md](workflow.md#working-without-api-keys-or-a-teammates-code) for exactly what that flag does.
- In tests, use `createFakePorts()` from `@libre/contracts/testing`. Pass overrides for single ports: `createFakePorts({ runs: myRuns })`.

## Fake data (`@libre/contracts/testing`)

- `createFakePorts(overrides?)` returns in-memory ports for all six, backed by `fixtures`. Text search is a simple substring match and `embed` is a hash, so results are deterministic but not meaningful.
- `fixtures` holds a few papers, passages (one with `hiddenTextFlag`), evidence cells, screening decisions and runs, with fixed ids.

## Schemas, by file

Each schema is a Zod object with a matching TypeScript type of the same name without `Schema`.

| File | What is in it |
|---|---|
| [`ids.ts`](../../packages/contracts/src/ids.ts) | Branded ids `<prefix>_<uuid>`: `ProjectId`, `PaperId`, `PassageId`, `ClaimId`, `RunId`, `JobId`, `ApprovalId`, `GapId`, `SectionId`, with a `*IdSchema` each. `newId(prefix)` makes one (it returns a plain string: check it with the matching schema) |
| [`project.ts`](../../packages/contracts/src/project.ts) | `Project`, `ResearchBrief`, `SubQuestion`, `SearchQuery` |
| [`literature.ts`](../../packages/contracts/src/literature.ts) | `SourceId` (the 8 sources), `Paper`, `Passage` (with `page`, `bbox`, `hiddenTextFlag`), `PassageHit`, `Citation`, `SearchLogEntry`, `ScreeningDecision`, `EvidenceCell`, and the function `paperDedupKey()` for merging duplicates |
| [`ideas.ts`](../../packages/contracts/src/ideas.ts) | `Gap`, `DebateArgument`, `ArgumentMap` |
| [`experiments.ts`](../../packages/contracts/src/experiments.ts) | `ExperimentSetup` (locked dataset, evaluation and metric), `Run` |
| [`writing.ts`](../../packages/contracts/src/writing.ts) | `Claim`, `ManuscriptSection`, `SectionVersion`, `CheckResult`, `Review` |
| [`platform.ts`](../../packages/contracts/src/platform.ts) | `AgentId` (nine ids: the eight agents plus `claimChecker`), `ProviderConfig`, `ModelRef`, `ModelAssignment`, `ModelAssignments` (provider list plus model per agent, with the "two families" rule), `Job`, `JobStatus`, `ApprovalKind`, `Approval`, `AuditEntry` |
| [`agents.ts`](../../packages/contracts/src/agents.ts) | An input and output schema for each agent: `PlannerInput`/`PlannerOutput`, `ResearchInput`/`ResearchOutput`, `ScreeningInput`/`ScreeningOutput`, `GapFinderInput`/`GapFinderOutput`, `IdeaDebateInput`/`IdeaDebateOutput`, `ExperimentInput`/`ExperimentOutput`, `DraftingInput`/`DraftingOutput`, `MockReviewerInput`/`MockReviewerOutput`, `ClaimCheckerInput`/`ClaimCheckerOutput` |
| [`ipc.ts`](../../packages/contracts/src/ipc.ts) | Messages between the window and the app: see below |
| [`module.ts`](../../packages/contracts/src/module.ts) | See below |
| [`ports.ts`](../../packages/contracts/src/ports.ts) | The ports above, `Ports`, `PortUnavailableError` |
| [`routes.ts`](../../packages/contracts/src/routes.ts) | `appRoutes.paper(paperId, passageId?)` gives `/literature/paper/<id>?passage=<id>`. Use it to link into another area's screen without importing it |

Approval kinds: `plan`, `screened_papers`, `chosen_gap`, `experiment_setup`, `submission`, `generic`.

Job statuses: `queued`, `running`, `waiting_approval`, `succeeded`, `failed`, `cancelled`.

## Module and job types

[`module.ts`](../../packages/contracts/src/module.ts) is what each feature package implements.

| Type | Side | What it is |
|---|---|---|
| `FeatureModule` | worker | `id`, `tablePrefix`, `jobs`, optional `tools(ctx)` and `providePorts(db)`. Exported from `src/worker.ts` |
| `FeatureUI` | window | `id`, `nav` entries, `routes`. Exported from `src/renderer.tsx` |
| `JobHandler<I>` | worker | `type`, an input schema, optional `limits`, and `run(ctx, input)`. Rules: [writing-jobs.md](writing-jobs.md) |
| `JobContext` | worker | What a handler gets: `jobId`, `db`, `ports`, `models`, `signal`, `progress`, `step`, `getCheckpoint`, `checkpoint`, `approval`, `audit` |
| `ModelRegistry` | worker | `forAgent(agentId)` returns `{ ref, model }[]` |
| `ApprovalOutcome<T>` | worker | `approved` or `edited` with a `value`, or `rejected` with an optional `reason` |
| `ToolContext` | worker | `db`, `ports`, `jobId`, `audit`: what a tool can use |
| `ModuleId` | both | `literature`, `ideas`, `writing`, `experiments` |

## Messages between the window and the app (IPC)

[`ipc.ts`](../../packages/contracts/src/ipc.ts) lists them all. The window can only use these. Each request is checked against its schema before it is handled.

Requests (`IpcInvoke`):

| Group | Channels |
|---|---|
| Projects | `project:create`, `project:open`, `project:pickDir`, `project:recent`, `project:current` |
| Jobs | `jobs:enqueue`, `jobs:list`, `jobs:cancel` |
| Approvals | `approvals:list`, `approvals:respond` |
| Audit | `audit:list` |
| Keys | `keys:set`, `keys:test`, `keys:status` |
| Settings | `settings:get`, `settings:set` |

Events pushed to the window (`IpcEvents`): `jobs:updated`, `jobs:progress`, `approvals:created`, `approvals:updated`.

The window never receives an API key. `keys:status` says only whether a key is stored. `keys:set` asks the researcher to confirm first when the system has no real key encryption.

## What belongs in contracts, and what does not

In: a shape that two areas share, or that crosses the window/worker boundary. Out: anything one area uses alone. Keep that in your own package and move it here only when a second area needs it.

`PauseForApproval` and other runner internals live in `@libre/core`, not here. Handlers never need them.
