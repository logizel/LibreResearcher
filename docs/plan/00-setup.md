# Scaffolding and Team Split Implementation Plan

> **Read this first: what changed while building.** This plan is the record of how the setup was built. The task text below is left as it was written, so it is still readable, but these things changed on the way. Where they disagree, the code and these notes are right.
>
> - **Module lists:** `apps/desktop/src/modules.ts` became two files, `modules.worker.ts` (`workerModules`) and `modules.ui.ts` (`uiModules`), so the window never loads database code.
> - **Approvals:** "all 3 approvals" for contracts is enforced by an `ownership` commit status (`.github/workflows/ownership.yml`, `scripts/check-ownership.mjs`), not by GitHub's code-owner review. Own folder: no approval. Someone else's folder: its owner. `packages/contracts`: both other people. Branch protection turns "Require review from Code Owners" **off** (see the top of `.github/CODEOWNERS`).
> - **Ports:** literature provides `passages`, `papers`, `evidence`, `search` and `embed`. Experiments provides `runs`.
> - **Model registry:** `forAgent(agentId)` returns `{ ref, model }[]`, not bare models.
> - **IPC:** added `audit:list`, `project:pickDir`, `project:recent`, `project:current` and the `approvals:updated` event. `keys:set` returns `{ stored, warning? }` and takes `allowWeak`. `keys:test` takes `{ providerId, modelId }`.
> - **Jobs:** `steps` are counted per job across retries and replays; time limits are per run. A clean close (`JobRunner.stop()`) uses no attempt; a crash does. A crash-looping job fails once its attempts are used up. `respond` and `cancel` write audit entries. Keys are removed from errors (and only errors).
> - **Install:** a root `postinstall` rebuilds `better-sqlite3` for Electron (no desktop `postinstall`). pnpm 12 uses `allowBuilds`; `onnxruntime-node` and `protobufjs` scripts are blocked on purpose. `ai` is version 7 (`generateObject` is deprecated; use `generateText` with `Output.object`).
> - **Desktop:** bundled `@libre/*` packages are dev dependencies of `apps/desktop`, which keeps the installer small. `LR_*` test switches are ignored by a packaged app. The release is published as a draft to the repository set in `apps/desktop/electron-builder.yml`.
> - **CI:** the Linux e2e run relaxes the runner's AppArmor user-namespace limit instead of using `--no-sandbox`.
> - **Commands:** `pnpm dev:fake` runs `pnpm dev` with `LR_FAKE_PORTS=1` and `LR_FAKE_MODELS=1` through `cross-env` (works on Windows). Test filters: `pnpm test packages/<dir>` or `pnpm test --project <name>`. `pnpm test packages` and a bare package name find nothing.
> - **Docs added:** `docs/team/setup.md` and `docs/team/writing-jobs.md`, besides the ones listed in Task 9.

> **Who does this:** Claude builds this whole setup before the three-person split starts. None of P1/P2/P3 builds it by hand. Each person's own work is in `p1-platform.md`, `p2-literature.md`, `p3-ideas-writing.md`; the shared timeline is in `roadmap.md`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce a monorepo that three people can build LibreResearcher in, in parallel and without conflicts. It has frozen shared contracts, a working walking skeleton (window → worker → per-module DB → job → approval → audit), four stub feature packages, CI, and the planning docs for each owner.

**Architecture:** pnpm workspace. `packages/contracts` holds every Zod schema and cross-area interface. `packages/core` holds the database, job queue, approvals, audit log and model registry. Each feature package exports one `FeatureModule` (worker side) and one `FeatureUI` (renderer side), and `apps/desktop/src/modules.worker.ts` and `modules.ui.ts` list them once. Feature packages never depend on each other; they read each other's data only through ports wired by core.

**Tech Stack:** Node 24+, pnpm 12 (the version in `packageManager`), TypeScript (strict), Electron 45 + electron-vite 6, React 19, react-router 7 (HashRouter), Zod 4, Drizzle ORM 0.45 + drizzle-kit, better-sqlite3, sqlite-vec, Vercel AI SDK (`ai`) with `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/openai-compatible`, Biome 2, lefthook, Vitest, Playwright (Electron e2e), electron-builder + electron-updater. Pre-installed in feature packages: `@tiptap/react` + `@tiptap/starter-kit`, `pdfjs-dist`, `@huggingface/transformers`.

**Spec:** `docs/superpowers/specs/2026-12-01-team-split-design.md` (requirements source: `LibreReseacher.pdf`)

## Global Constraints

- Package scope is `@libre/*`: `@libre/contracts`, `@libre/core`, `@libre/ui`, `@libre/feature-literature`, `@libre/feature-ideas`, `@libre/feature-writing`, `@libre/feature-experiments`, and the app `@libre/desktop`.
- Owners: P1 owns `apps/desktop`, `packages/core`, `packages/ui`, `packages/feature-experiments`. P2 owns `packages/feature-literature`. P3 owns `packages/feature-ideas` and `packages/feature-writing`. All three own `packages/contracts`.
- No `packages/feature-*/package.json` may list another `@libre/feature-*` package. Feature packages may depend only on `@libre/contracts`, `@libre/core` and `@libre/ui`.
- Table prefixes: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. Migrations-tracking table per module: `__drizzle_migrations_<moduleId>` (`core` for core). No foreign keys across prefixes.
- Migrations live at `packages/<pkg>/drizzle/` and are generated by that package's own `drizzle.config.ts`.
- API keys never appear in project files, in settings JSON, in IPC replies to the renderer, or in logs. They are stored via Electron `safeStorage`.
- One project = one folder: `<dir>/project.sqlite`, `<dir>/pdfs/`, `<dir>/experiments/`.
- `apps/desktop/src/modules.worker.ts` and `apps/desktop/src/modules.ui.ts` are written once, in Task 7, and list all four modules. Nobody edits them afterwards.
- Tests run under Electron's Node (`ELECTRON_RUN_AS_NODE=1`), so native modules are built once, for Electron.

## Review Focus

1. **Linux without a keyring.** If `safeStorage` falls back to `basic_text`, the user must be warned before a key is stored. It must never happen silently. *Test: Task 5, `warns when backend is basic_text`.*
2. **App closed or crashed mid-job.** On next start, jobs left in `running` go back to `queued` and resume from their last checkpoint, instead of staying stuck. *Test: Task 4, `resets orphaned running jobs and resumes from checkpoint`.*
3. **Reopening an existing project, including one in a path with spaces or non-ASCII characters.** Migrations run idempotently and data survives. *Test: Task 3, `reopens project in path with spaces and unicode without re-applying migrations`.*
4. **An approval answered twice, or answered after its job was cancelled.** The second answer is refused, and the job never resumes twice. *Test: Task 4, `rejects second response and response to cancelled job`.*
5. **A feature module's migration fails.** Opening the project fails with an error naming that module, and that module's tables are not half-created. *Test: Task 3, `migration failure names module and rolls back`.*

---

## File Structure

```
package.json  pnpm-workspace.yaml  tsconfig.base.json  biome.json  lefthook.yml
vitest.config.ts  .gitattributes  .editorconfig  .nvmrc  .gitignore
scripts/check-boundaries.mjs              Rule 3 enforcement
packages/contracts/src/
  ids.ts            branded ids + newId()
  project.ts        Project, ResearchBrief, SubQuestion, SearchQuery
  literature.ts     Paper, Passage, Citation, SearchLogEntry, ScreeningDecision, EvidenceCell, paperDedupKey()
  ideas.ts          Gap, DebateArgument, ArgumentMap
  experiments.ts    ExperimentSetup, Run
  writing.ts        Claim, ManuscriptSection, SectionVersion, CheckResult, Review
  platform.ts       Job, Approval, AuditEntry, ProviderConfig, ModelRef, ModelAssignment, AgentId
  agents.ts         per-agent input/output schemas
  ports.ts          PassagesPort, PapersPort, EvidencePort, RunsPort, SearchPort, EmbedPort, Ports, PortUnavailableError
  routes.ts         appRoutes (cross-area links)
  module.ts         ModuleId, FeatureModule, FeatureUI, JobHandler, JobContext, ToolContext
  ipc.ts            IpcInvoke, IpcEvents channel maps
  index.ts
  testing/fixtures.ts  testing/fakePorts.ts  testing/index.ts
packages/core/src/
  db/open.ts  db/migrate.ts  db/schema.ts            core_ tables
  jobs/runner.ts  jobs/retry.ts  jobs/approvals.ts
  audit.ts  ports.ts  models/registry.ts  models/fake.ts  keys/vault.ts  context.ts  index.ts
packages/ui/src/       tokens.css  AppShell.tsx  ApprovalCard.tsx  ProgressLog.tsx  Button.tsx  index.ts
packages/feature-<id>/ package.json  drizzle.config.ts  drizzle/  src/db/schema.ts  src/jobs/demo.ts
                       src/worker.ts  src/renderer.tsx  src/screens/Home.tsx  test/
apps/desktop/          electron.vite.config.ts  electron-builder.yml
  src/modules.worker.ts  src/modules.ui.ts  src/main/{index,window,vault,worker-host,updater,ipc}.ts  src/preload/index.ts
  src/worker/{index,bridge}.ts  src/renderer/{main.tsx,App.tsx,screens/{Settings,Approvals,Jobs,Projects}.tsx}
  e2e/smoke.spec.ts
.github/CODEOWNERS  .github/pull_request_template.md  .github/workflows/{ci,release}.yml
CLAUDE.md  README.md  docs/architecture.md  docs/team/{ownership,workflow,contracts}.md
docs/plan/{00-setup,roadmap,p1-platform,p2-literature,p3-ideas-writing}.md   (written before Task 1)
```

---

### Task 1: Root workspace and tooling

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json`, `lefthook.yml`, `vitest.config.ts`, `.gitattributes`, `.editorconfig`, `.nvmrc`, `scripts/check-boundaries.mjs`, `scripts/check-boundaries.test.mjs`
- Modify: `.gitignore`: replace the Next.js template with node/electron entries (`node_modules/`, `out/`, `dist/`, `release/`, `coverage/`, `*.sqlite`, `.env*`, `test-results/`)
- Leave `LibreReseacher.pdf` untracked; Task 9 moves it into `docs/`

**Interfaces:**
- Produces root scripts used by every later task:
  - `pnpm typecheck`: `pnpm -r typecheck`
  - `pnpm lint`: `biome check . && node scripts/check-boundaries.mjs`
  - `pnpm test`: `cross-env ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run`
  - `pnpm dev`: `pnpm --filter @libre/desktop dev`
  - `pnpm build`: `pnpm -r build`
  - `pnpm db:generate`: `pnpm -r --if-present db:generate`
- `checkBoundaries(rootDir: string): string[]` returns violation messages (empty means OK). The CLI exits 1 if any are found.

- [ ] **Step 1: Write the boundary checker test** (`scripts/check-boundaries.test.mjs`, run by Vitest). Build temp fixture workspaces in `os.tmpdir()`:
```js
expect(checkBoundaries(okRoot)).toEqual([])
expect(checkBoundaries(depRoot)).toEqual([expect.stringContaining('feature-writing depends on @libre/feature-literature')])
expect(checkBoundaries(relRoot)).toEqual([expect.stringContaining('feature-writing/src/x.ts imports ../../feature-literature')])
```
- [ ] **Step 2:** Write the root config. Use a `pnpm-workspace.yaml` with `packages: [apps/*, packages/*]` and `onlyBuiltDependencies: [electron, better-sqlite3, esbuild]`. `tsconfig.base.json`: strict, `module`/`moduleResolution` `bundler`, `target` ES2023, `jsx` `react-jsx`, `verbatimModuleSyntax`. `biome.json`: formatter on, 2-space indent, line width 100, single quotes, recommended lint rules, ignore `**/drizzle/**`, `out`, `release`. `vitest.config.ts`: `test.projects: ['packages/*', 'apps/desktop', 'scripts']`. `lefthook.yml`: pre-commit runs `biome check --write --staged` and re-stages fixed files. `.gitattributes`: `* text=auto eol=lf`, `pnpm-lock.yaml -diff linguist-generated`, `**/drizzle/** linguist-generated`. `.nvmrc`: `24`. Root devDependencies: `electron`, `vitest`, `@biomejs/biome`, `lefthook`, `typescript`, `cross-env`.
- [ ] **Step 3:** Implement `scripts/check-boundaries.mjs`. It scans `packages/feature-*/package.json` dependency fields and `packages/feature-*/src/**/*.{ts,tsx}` for `@libre/feature-` imports, or relative imports that climb into a sibling feature package.
- [ ] **Step 4:** Run `pnpm install && pnpm test scripts`. Expected: 3 tests pass. Then run `pnpm lint`. Expected: exit 0.
- [ ] **Step 5:** Commit `chore: root workspace, biome, lefthook, vitest, boundary checker`.

---

### Task 2: Contracts — schemas, ports, module interfaces, fakes

**Files:**
- Create: everything under `packages/contracts/` listed in File Structure, plus `package.json` (deps: `zod`; peer/dev: `ai` for the `ToolSet` type), `tsconfig.json`, `test/*.test.ts`

**Interfaces (Produces; every later task and every owner depends on these exact names):**
- `ids.ts`: branded string types `ProjectId, PaperId, PassageId, ClaimId, RunId, JobId, ApprovalId, GapId, SectionId`. Prefixes: `prj_ pap_ pas_ clm_ run_ job_ apr_ gap_ sec_`. Provides `newId<P extends IdPrefix>(prefix: P): string`, which returns the prefix + `crypto.randomUUID()`, and a matching Zod schema per id, e.g. `PassageIdSchema`.
- `platform.ts`:
  - `AgentId` = `'planner'|'research'|'screening'|'gapFinder'|'ideaDebate'|'experiment'|'drafting'|'mockReviewer'|'claimChecker'`
  - `ProviderConfig { id: string; kind: 'openai'|'anthropic'|'google'|'openai-compatible'; baseURL?: string; family: string }`
  - `ModelRef { providerId: string; modelId: string }`
  - `ModelAssignment { agentId: AgentId; models: ModelRef[] }`: `claimChecker` must have exactly 2 models whose providers have different `family`; `gapFinder` must have ≥1
  - `JobStatus` = `'queued'|'running'|'waiting_approval'|'succeeded'|'failed'|'cancelled'`
  - `Job { id, module: ModuleId, type, status, input: unknown, checkpoint: unknown|null, attempts, steps, error: string|null, createdAt, updatedAt }`
  - `ApprovalKind` = `'plan'|'screened_papers'|'chosen_gap'|'experiment_setup'|'submission'|'generic'`
  - `Approval { id, jobId, key, kind, payload: unknown, status: 'pending'|'approved'|'edited'|'rejected', response: unknown|null, createdAt, respondedAt: number|null }`
  - `AuditEntry { id, ts, actor: 'agent'|'researcher'|'system', module: ModuleId|'core', action, jobId: JobId|null, model: ModelRef|null, promptHash: string|null, detail: unknown }`
- `project.ts`: `Project { id, name, topic, venue, yearFrom, yearTo, createdAt }`, `ResearchBrief`, `SubQuestion`, `SearchQuery { subQuestionId, text, synonyms: string[] }`.
- `literature.ts`:
  - `Paper { id, doi?, arxivId?, pmid?, title, year, authors: string[], venue?, abstract?, oaPdfUrl?, sources: SourceId[] }`. `SourceId` = `'openalex'|'semanticscholar'|'arxiv'|'crossref'|'pubmed'|'unpaywall'|'core'|'dblp'`.
  - `Passage { id, paperId, text, page, bbox: [x0,y0,x1,y1]|null, section?, kind: 'text'|'table', hiddenTextFlag: boolean }`
  - `PassageHit { passage: Passage; score: number }`
  - `Citation { citingPaperId, citedPaperId }`
  - `SearchLogEntry`
  - `ScreeningDecision { paperId, decision: 'include'|'exclude', reason, by: 'agent'|'researcher' }`
  - `EvidenceCell { paperId, column: 'method'|'dataset'|'metric'|'result', value, passageId, confirmed: boolean }`
  - `paperDedupKey(p): string` returns the first available key in this order: `doi:<lowercased>`, `arxiv:<id without version>`, `pmid:<id>`, `tyfa:<normalized title>|<year>|<first author last name lowercased>`.
- `ideas.ts`: `Gap { id, kind: 'empty_cell'|'contradiction'|'unexplored_future_work', description, evidence: PassageId[], proposedBy: ModelRef }`, `DebateArgument { gapId, role: 'advocate'|'skeptic'|'novelty', claim, supports: PassageId[], attacks?: number }`, `ArgumentMap { gapId, arguments: DebateArgument[] }`.
- `experiments.ts`: `ExperimentSetup { gapId, datasetHash, evalScriptHash, metric, locked: true }`, `Run { id, setupId, methodDiff, metrics: Record<string, number>, kept: boolean, logPath, pythonVersion, packages: Record<string,string>, startedAt, durationMs }`.
- `writing.ts`: `Claim { id, sectionId, text, passageIds: PassageId[], runIds: RunId[], status: 'unchecked'|'supported'|'unsure'|'failed' }`, `ManuscriptSection { id, title, order }`, `SectionVersion { sectionId, version, doc: unknown, createdAt }`, `CheckResult { claimId|null, check: 'claim'|'quote'|'numbers'|'doi'|'similarity'|'venue', ok: boolean, detail }`, `Review { reviewer: string, isAreaChair: boolean, points: { text, sendTo: 'research'|'experiment'|'drafting' }[] }`.
- `agents.ts`: one `<Agent>Input` / `<Agent>Output` Zod pair per `AgentId`, matching the PDF's "Reads"/"Writes" columns, e.g. `PlannerInput { topic, venue, yearFrom, yearTo }` → `PlannerOutput { brief: ResearchBrief, subQuestions: SubQuestion[], queries: SearchQuery[] }`.
- `ports.ts`:
  - `PassagesPort { getPassage(id): Promise<Passage|null>; searchPassages(q: { text: string; limit?: number; paperIds?: PaperId[] }): Promise<PassageHit[]> }`
  - `PapersPort { getPaper(id): Promise<Paper|null>; listPapers(f?: { included?: boolean }): Promise<Paper[]> }`
  - `EvidencePort { getConfirmedTable(): Promise<EvidenceCell[]> }`
  - `RunsPort { getRun(id): Promise<Run|null>; listRuns(): Promise<Run[]> }`
  - `SearchPort { searchPapers(q: { text: string; yearFrom?: number; yearTo?: number; limit?: number }): Promise<Paper[]> }`: provided by literature, used by the idea debate's novelty checker
  - `EmbedPort { embed(texts: string[]): Promise<Float32Array[]> }`: provided by literature, used by the similarity check
  - `Ports = { passages; papers; evidence; runs; search; embed }`
- `routes.ts`: `appRoutes = { paper: (paperId: PaperId, passageId?: PassageId) => string }`. It returns `/literature/paper/<paperId>` plus `?passage=<passageId>` when given, so the writing area can link to the PDF view without importing literature.
  - `class PortUnavailableError extends Error { port: keyof Ports }`
- `module.ts`:
  - `ModuleId` = `'literature'|'ideas'|'writing'|'experiments'`
  - `JobHandler<I> { type: string; input: ZodType<I>; limits?: { maxSteps?: number; maxMs?: number; maxAttempts?: number }; run(ctx: JobContext, input: I): Promise<unknown> }`
  - `JobContext { jobId; db: BetterSQLite3Database; ports: Ports; models: ModelRegistry; signal: AbortSignal; progress(message: string, data?: unknown): void; step(): void; getCheckpoint<T>(): T|null; checkpoint(value: unknown): void; approval<T>(key: string, kind: ApprovalKind, payload: unknown): ApprovalOutcome<T>; audit(e: Omit<AuditEntry,'id'|'ts'|'module'|'jobId'>): void }`
  - `ApprovalOutcome<T> = { status: 'approved'; value: T } | { status: 'edited'; value: T } | { status: 'rejected'; reason?: string }`. `approval()` throws the internal `PauseForApproval` when still pending.
  - `ModelRegistry { forAgent(agentId: AgentId): { ref: ModelRef; model: LanguageModel }[] }` (ref is needed for audit entries, `Gap.proposedBy`, claim-checker verdicts)
  - `ToolContext = Pick<JobContext,'db'|'ports'|'jobId'|'audit'>`
  - `FeatureModule { id: ModuleId; tablePrefix: string; jobs: JobHandler<any>[]; tools?: (ctx: ToolContext) => ToolSet; providePorts?: (db) => Partial<Ports> }`
  - `FeatureUI { id: ModuleId; nav: { label: string; path: string }[]; routes: { path: string; Component: ComponentType }[] }`
- `ipc.ts`:
  - `IpcInvoke` map: `project:create`, `project:open`, `jobs:enqueue({module,type,input})`, `jobs:list`, `jobs:cancel`, `approvals:list`, `approvals:respond({id, decision: 'approved'|'edited'|'rejected', value?, reason?})`, `keys:set({providerId,key,allowWeak?}) → KeySetResult { stored: boolean; warning?: 'weak_backend' }`, `keys:test(providerId)`, `keys:status() → { providerId, stored: boolean }[] + backend`, `settings:get`, `settings:set`
  - `IpcEvents` map: `jobs:updated(Job)`, `jobs:progress({jobId,message,data})`, `approvals:created(Approval)`
- `testing/`: `fixtures` (3 papers, 9 passages including one table passage and one `hiddenTextFlag: true`, 2 runs, 4 evidence cells) and `createFakePorts(overrides?): Ports`. Fake `searchPassages` does case-insensitive substring scoring and never returns hidden-text passages. Fake `searchPapers` filters fixture papers by title substring and year range. Fake `embed` returns deterministic 8-dimension vectors from a character hash, so equal texts get equal vectors.

- [ ] **Step 1: Write failing tests** in `packages/contracts/test/`:
```ts
// literature.test.ts
expect(paperDedupKey({doi:'10.1/ABC', arxivId:'2101.1v2', title:'X', year:2020, authors:['A B']})).toBe('doi:10.1/abc')
expect(paperDedupKey({arxivId:'2101.00001v3', title:'X', year:2020, authors:['A B']})).toBe('arxiv:2101.00001')
expect(paperDedupKey({title:'  Deep  Nets!', year:2020, authors:['Ada Lovelace']})).toBe('tyfa:deep nets|2020|lovelace')
// platform.test.ts
expect(ModelAssignmentsSchema.safeParse(twoSameFamilyClaimChecker).success).toBe(false)
expect(ModelAssignmentsSchema.safeParse(twoDifferentFamilies).success).toBe(true)
// ids.test.ts
expect(newId('pas')).toMatch(/^pas_[0-9a-f-]{36}$/)
// fakePorts.test.ts
const ports = createFakePorts()
expect((await ports.passages.searchPassages({text:'transformer'})).every(h => !h.passage.hiddenTextFlag)).toBe(true)
expect(await ports.runs.getRun(fixtures.runs[0].id)).toEqual(fixtures.runs[0])
expect(await ports.embed.embed(['a', 'a'])).toSatisfy(([x, y]) => x.every((v, i) => v === y[i]))
expect(appRoutes.paper('pap_1' as PaperId, 'pas_2' as PassageId)).toBe('/literature/paper/pap_1?passage=pas_2')
```
`ModelAssignmentsSchema` validates `{ providers: ProviderConfig[]; assignments: ModelAssignment[] }` (cross-field family check via `superRefine`).
- [ ] **Step 2:** Run `pnpm test packages/contracts`. Expected: FAIL (modules not found).
- [ ] **Step 3:** Implement all contracts files per the Interfaces block. Types are `z.infer` of the schemas, and every schema is exported as `<Name>Schema`.
- [ ] **Step 4:** Run `pnpm test packages/contracts && pnpm --filter @libre/contracts typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(contracts): domain schemas, ports, module interfaces, fakes`.

---

### Task 3: Core — project database and per-module migrations

**Files:**
- Create: `packages/core/package.json` (deps: `@libre/contracts`, `drizzle-orm`, `better-sqlite3`, `sqlite-vec`; dev: `drizzle-kit`, `@types/better-sqlite3`), `drizzle.config.ts`, `src/db/schema.ts`, `src/db/open.ts`, `src/db/migrate.ts`, `drizzle/` (generated), `test/db.test.ts`

**Interfaces:**
- Produces:
  - `openProject(dir: string, modules: { id: ModuleId | 'core'; migrationsFolder: string }[]): ProjectHandle`
  - `ProjectHandle { dir; sqlite: Database; db: BetterSQLite3Database; close(): void }`
  - `openProject` creates `dir`, `dir/pdfs`, `dir/experiments` and `dir/project.sqlite`, sets `journal_mode=WAL` and `foreign_keys=ON`, loads sqlite-vec, then migrates `core` followed by the modules in the given order.
  - `class ModuleMigrationError extends Error { moduleId: string }`
  - `coreMigrationsFolder: string` (exported path)
- Core tables (`src/db/schema.ts`): `core_project` (single row), `core_jobs`, `core_approvals` (unique index on `(job_id, key)`), `core_audit`. Columns mirror the `Job`/`Approval`/`AuditEntry` contracts; JSON fields use `text({ mode: 'json' })`.

- [ ] **Step 1: Write failing tests** (temp dirs via `fs.mkdtempSync`):
  - `creates project folder layout and core tables`: after `openProject(tmp, [])`, `pdfs/`, `experiments/` and `project.sqlite` exist, and `sqlite_master` contains `core_jobs`.
  - `loads sqlite-vec`: `select vec_version()` returns a string.
  - `migrates each module with its own tracking table`: given two fixture migration folders (`test/fixtures/mod-a`, `mod-b`, each creating one `lit_x`/`wr_y` table), the tables `__drizzle_migrations_literature` and `__drizzle_migrations_writing` both exist.
  - `reopens project in path with spaces and unicode without re-applying migrations`: dir name `my proj ü`. Insert a row, close, reopen. The row is still there, and the count in `__drizzle_migrations_core` is unchanged.
  - `migration failure names module and rolls back`: fixture `mod-bad` has 2 statements, the second invalid. Expect `ModuleMigrationError` with `moduleId === 'writing'`, and the table from the first statement must not exist.
- [ ] **Step 2:** Run `pnpm test packages/core`. Expected: FAIL.
- [ ] **Step 3:** Implement. Use `migrate(db, { migrationsFolder, migrationsTable: '__drizzle_migrations_' + id })` from `drizzle-orm/better-sqlite3/migrator`, wrapping each module's call so errors rethrow as `ModuleMigrationError`. Drizzle runs each module's pending migrations in one transaction, which is what the rollback test pins. Run `pnpm --filter @libre/core db:generate` to produce `drizzle/`.
- [ ] **Step 4:** Run `pnpm test packages/core`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): project db with sqlite-vec and per-module migrations`.

---

### Task 4: Core — job runner, approvals, retries/limits, audit, ports wiring

**Files:**
- Create: `packages/core/src/jobs/runner.ts`, `jobs/retry.ts`, `jobs/approvals.ts`, `src/audit.ts`, `src/ports.ts`, `src/context.ts`, `test/runner.test.ts`, `test/ports.test.ts`

**Interfaces:**
- Consumes: `ProjectHandle` (Task 3); `FeatureModule`, `JobHandler`, `JobContext`, `Ports`, `ApprovalOutcome` (Task 2).
- Produces:
  - `createJobRunner(opts: { project: ProjectHandle; modules: FeatureModule[]; ports: Ports; models: ModelRegistry; emit: (e: RunnerEvent) => void; sleep?: (ms) => Promise<void>; now?: () => number }): JobRunner`
  - `JobRunner { enqueue(module, type, input): JobId; tick(): Promise<void> /* runs queued jobs until none runnable */; respond(approvalId, r: { decision; value?; reason? }): void; cancel(jobId): void; recover(): void /* running → queued */; list(): Job[]; listApprovals(status?): Approval[] }`
  - `RunnerEvent` = `{ type: 'job'; job: Job } | { type: 'progress'; jobId; message; data? } | { type: 'approval'; approval: Approval }`
  - `withRetry<T>(fn, { maxAttempts = 3, baseMs = 500, sleep }): Promise<T>`, with backoff `baseMs * 2**attempt`
  - `class StepLimitError`, `class TimeLimitError`. Defaults: `maxSteps = 200`, `maxMs = 30 * 60_000`
  - `writeAudit(db, entry): void`, `listAudit(db, filter?): AuditEntry[]`
  - `wirePorts(provided: Partial<Ports>[], opts?: { fakes?: boolean }): Ports`. Missing ports become a proxy whose methods throw `PortUnavailableError`, or use `createFakePorts()` when `fakes` is true (desktop sets this from `LR_FAKE_PORTS=1`). Two modules providing the same port is an error.
  - `assembleContext(parts: { brief?: ResearchBrief; inputs: unknown; passages?: Passage[] }): string`, with stable section headers `## Brief`, `## Inputs`, `## Passages` and each passage prefixed `[<passageId>]`
- Approval semantics (replay model): `ctx.approval(key, …)` looks up `(jobId, key)`.
  - Missing → insert pending, emit `approval`, throw `PauseForApproval`. The runner sets the job to `waiting_approval`.
  - Pending → throw `PauseForApproval`.
  - Resolved → return the outcome.

  `respond()` sets the status and re-queues the job. The handler re-runs from the start and uses `getCheckpoint()` to skip finished work.

- [ ] **Step 1: Write failing tests** with a test module whose handler records calls:
  - `runs a queued job to succeeded and emits progress`
  - `pauses on approval, resumes with approved value`: the first `tick` leaves the job `waiting_approval`. `respond(id,{decision:'approved', value:{x:1}})` then `tick`, and the handler received `{status:'approved', value:{x:1}}`. The job ends `succeeded`.
  - `edited and rejected outcomes reach the handler`
  - `rejects second response and response to cancelled job`: a second `respond` throws `/already resolved/`. After `cancel(jobId)`, responding to its pending approval throws `/cancelled/`, and the job stays `cancelled`.
  - `resets orphaned running jobs and resumes from checkpoint`: set a job to `running` with checkpoint `{done:2}` directly in the DB, then create a new runner and call `recover()` + `tick()`. The handler sees `getCheckpoint()` → `{done:2}`.
  - `retries with growing waits then fails`: the handler always throws. With `maxAttempts:3`, fake sleep records `[500,1000]`, the job ends `failed`, and `error` holds the message.
  - `stops at step limit`: the handler calls `ctx.step()` 6 times with `maxSteps:5` → `failed` with `StepLimitError` message.
  - `writes audit entries with module and jobId filled in`
  - `ports.test.ts`: `wirePorts([])` → `passages.getPassage` rejects with `PortUnavailableError` (`port === 'passages'`). `wirePorts([], {fakes:true})` returns fixture data. Duplicate providers throw.
- [ ] **Step 2:** Run `pnpm test packages/core`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement per the Interfaces block. The runner is single-threaded and runs one job at a time (parallel research agents are a later P1 enhancement noted in `docs/plan/p1-platform.md`). Time limits use an `AbortController` whose signal is passed in `ctx.signal`.
- [ ] **Step 4:** Run `pnpm test packages/core`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): job runner with approvals, retries, limits, audit, ports`.

---

### Task 5: Core — model registry, fake model, key vault

**Files:**
- Create: `packages/core/src/models/registry.ts`, `models/fake.ts`, `src/keys/vault.ts`, `src/index.ts` (public exports for all of core), `test/models.test.ts`, `test/vault.test.ts`
- Modify: `packages/core/package.json` to add `ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/openai-compatible`

**Interfaces:**
- Produces:
  - `createModelRegistry(opts: { settings: ModelSettings; getKey: (providerId: string) => string | null; fake?: boolean }): ModelRegistry`
  - `ModelSettings = { providers: ProviderConfig[]; assignments: ModelAssignment[] }`
  - `forAgent(agentId)` returns one `{ ref, model }` per `ModelRef` (`ref` echoes the assignment; with `fake: true` it is `{ providerId: "fake", modelId: "fake" }`), built with the provider factory for `kind` (`createOpenAI`, `createAnthropic`, `createGoogleGenerativeAI`, `createOpenAICompatible({ baseURL, name: id })`). It throws `MissingKeyError { providerId }` if the key is absent and `UnassignedAgentError { agentId }` if there is no assignment. With `fake: true`, every agent gets `createFakeModel()`.
  - `createFakeModel(script?: string[]): LanguageModel`, built on the AI SDK's mock language model from `ai/test`. It returns the scripted responses in order, defaulting to `'fake response'`, and supports `generateObject` with JSON text.
  - `testProviderKey(cfg: ProviderConfig, key: string, modelId: string): Promise<{ ok: true } | { ok: false; error: string }>`: one `generateText` with `maxOutputTokens: 16`, the smallest value OpenAI's Responses API accepts (PDF: "Each key is tested with a small call when it's added").
  - `createKeyVault(opts: { file: string; crypto: { isAvailable(): boolean; backend(): string; encrypt(s): Buffer; decrypt(b): string } }): KeyVault`
  - `KeyVault { set(providerId, key, opts?: { allowWeak?: boolean }): KeySetResult; get(providerId): string|null; delete(providerId): void; status(): { providerId; stored: boolean }[]; backend(): string }`. On a weak backend, nothing is written unless `allowWeak` is true. `KeySetResult` comes from contracts.
  - The file stores base64 ciphertext only. `set` throws `VaultUnavailableError` when `isAvailable()` is false. Desktop passes Electron `safeStorage` (`getSelectedStorageBackend()` on Linux, otherwise `'os'`).

- [ ] **Step 1: Write failing tests:**
  - `models.test.ts`:
    - `resolves one model per ref for claimChecker`: length 2.
    - `throws MissingKeyError naming provider`
    - `throws UnassignedAgentError`
    - `fake registry returns scripted text via generateText`: `generateText({ model: forAgent('planner')[0].model, prompt: 'x' })`, then `.text === 'hello'`.
  - `vault.test.ts`:
    - `round-trips a key and file never contains plaintext`: read the file and expect it not to contain `sk-test-123`.
    - `warns when backend is basic_text`: without `allowWeak`, `set` returns `{ stored: false, warning: 'weak_backend' }` and writes nothing; with it, `{ stored: true, warning: 'weak_backend' }`.
    - `refuses when encryption unavailable`
    - `status lists providers without keys`
- [ ] **Step 2:** Run `pnpm test packages/core`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement per the Interfaces block.
- [ ] **Step 4:** Run `pnpm test packages/core && pnpm --filter @libre/core typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): model registry, fake model, key vault`.

---

### Task 6: Four stub feature packages + shared UI kit

**Files:**
- Create for each `<id>` in `literature`, `ideas`, `writing`, `experiments` (prefixes `lit_`, `idea_`, `wr_`, `exp_`):
  - `packages/feature-<id>/package.json`
  - `drizzle.config.ts` (with `migrations.table` unused at runtime; core passes the table name)
  - `src/db/schema.ts`: one table `<prefix>demo_items { id text pk, label text, created_at integer }`
  - `drizzle/` (generated)
  - `src/jobs/demo.ts`
  - `src/worker.ts` exporting `export const <id>Module: FeatureModule`
  - `src/renderer.tsx` exporting `export const <id>UI: FeatureUI`
  - `src/screens/Home.tsx`
  - `test/module.test.ts`
  - `README.md`: owner, scope pointer to `docs/plan/*.md`
- Create: `packages/ui/` (`package.json`, `src/tokens.css`, `Button.tsx`, `AppShell.tsx`, `ApprovalCard.tsx`, `ProgressLog.tsx`, `index.ts`, `test/ApprovalCard.test.tsx` with jsdom + `@testing-library/react`)
- Preinstalled dependencies (from the PDF, so the lockfile rarely changes later):
  - literature: `pdfjs-dist`, `@huggingface/transformers`
  - writing: `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`
  - all four: `@libre/contracts`, `@libre/core`, `@libre/ui`, `zod`, `drizzle-orm`, `react`
  - ui: `react`, `react-dom`, `react-router`

**Interfaces:**
- Consumes: `FeatureModule`, `FeatureUI`, `JobHandler` (Task 2); `createJobRunner`, `openProject` (Tasks 3–4).
- Produces:
  - `literatureModule`, `ideasModule`, `writingModule`, `experimentsModule`, and the matching `literatureUI` … `experimentsUI`
  - Each package `exports` map: `"./worker"` → `src/worker.ts` and `"./renderer"` → `src/renderer.tsx` (renderer entry must never import node modules), plus `"./migrations"` → the `drizzle/` path string via `src/migrations.ts` exporting `migrationsFolder`
  - Demo job type `'<id>.demo'` with input `{ label: string }`. It calls `progress('starting')`, then `approval('confirm', 'generic', { label })`, inserts a row into its demo table, writes an audit entry `action: 'demo.done'`, and returns `{ ok: true }`.
  - `literatureModule.providePorts` returns `{ passages, papers, evidence }` backed by fakes for now, marked `// TODO(P2): replace with lit_ tables`. `experimentsModule.providePorts` returns `{ runs }` the same way. Ideas and writing provide none.
  - UI kit: `AppShell({ nav, children })`, `ApprovalCard({ approval, onRespond })` (Approve / Edit / Reject buttons), `ProgressLog({ events })`, `Button`.

- [ ] **Step 1: Write failing tests.** Same shape in each package:
```ts
const project = openProject(tmp, [{ id: 'core', migrationsFolder: coreMigrationsFolder }, { id: literatureModule.id, migrationsFolder }])
const runner = createJobRunner({ project, modules: [literatureModule], ports: wirePorts([], { fakes: true }), models: createModelRegistry({ settings: emptySettings, getKey: () => null, fake: true }), emit })
const id = runner.enqueue('literature', 'literature.demo', { label: 'a' })
await runner.tick(); expect(runner.list()[0].status).toBe('waiting_approval')
runner.respond(runner.listApprovals('pending')[0].id, { decision: 'approved', value: true }); await runner.tick()
expect(runner.list()[0].status).toBe('succeeded')
expect(project.sqlite.prepare('select count(*) c from lit_demo_items').get().c).toBe(1)
```
Also add:
- `feature-writing/test/ports.test.ts`, `reads passages through the port without literature code`. A writing demo-path helper `loadClaimPassages(ports: Ports, ids: PassageId[]): Promise<Passage[]>` (in `src/checks/loadPassages.ts`) returns fixture passages from `createFakePorts()`. This is the pattern P3 uses before P2's real port exists.
- `ApprovalCard.test.tsx`: clicking Reject calls `onRespond({ decision: 'rejected' })`.
- [ ] **Step 2:** Run `pnpm test packages`. Expected: FAIL.
- [ ] **Step 3:** Implement all four packages and `ui`. Run `pnpm db:generate`.
- [ ] **Step 4:** Run `pnpm test && pnpm lint && pnpm typecheck`. Expected: PASS, and the boundary checker reports nothing.
- [ ] **Step 5:** Commit `feat: stub feature packages for all four areas and shared UI kit`.

---

### Task 7: Desktop app — main, worker, preload, renderer, module lists

**Files:**
- Create:
  - `apps/desktop/package.json` (deps: all `@libre/*`, `electron-updater`, `react`, `react-dom`, `react-router`; dev: `electron-vite`, `electron-builder`, `@vitejs/plugin-react`, `@playwright/test`; `postinstall`: `electron-builder install-app-deps`)
  - `electron.vite.config.ts`: main, preload and renderer, with an extra main-process input `worker` → `src/worker/index.ts`
  - `electron-builder.yml`
  - `src/modules.worker.ts`, `src/modules.ui.ts`, `src/main/*.ts`, `src/preload/index.ts`, `src/worker/*.ts`, `src/renderer/**`
  - `test/ipc.test.ts`, `e2e/smoke.spec.ts`, `playwright.config.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–6.
- Produces:
  - `src/modules.worker.ts` exports `workerModules: FeatureModule[]` (imports from `@libre/feature-*/worker`) and `src/modules.ui.ts` exports `uiModules: FeatureUI[]` (imports from `@libre/feature-*/renderer`), in the order literature, ideas, writing, experiments. These files are written once and owned by P1.
  - **main:** creates a `BrowserWindow` (contextIsolation on, sandbox on, nodeIntegration off) and starts the worker with `utilityProcess.fork`. If the worker exits unexpectedly, main restarts it once and sends a `jobs:updated` refresh. Main owns:
    - the key vault (`userData/keys.json`, Electron `safeStorage`)
    - settings (`userData/settings.json`: `ModelSettings` + recent projects)
    - the IPC handlers for the `IpcInvoke` map

    Job, project and approval calls are forwarded to the worker over a `MessageChannelMain` port, and worker events are re-emitted to the renderer as `IpcEvents`. When the worker asks for keys (`{ kind: 'getKey', providerId }`), only main answers, and only over the worker port. Keys are never sent to the renderer.
  - **updater:** `electron-updater`'s `autoUpdater.checkForUpdatesAndNotify()` runs only when `app.isPackaged`.
  - **worker:** on `project:open`, it calls:
    - `openProject(dir, [core, ...workerModules.map(m => ({ id: m.id, migrationsFolder: resolveMigrations(m.id) }))])`
    - `wirePorts(workerModules.map(m => m.providePorts?.(db) ?? {}), { fakes: process.env.LR_FAKE_PORTS === '1' })`
    - `createJobRunner`
    - `recover()`
    - and then ticks whenever a job is enqueued or an approval is answered.

    `resolveMigrations(id)` returns `path.join(process.resourcesPath, 'migrations', id)` when packaged, or the package's `migrationsFolder` export in dev.
  - **preload:** `window.libre = { invoke<K extends keyof IpcInvoke>(k, arg), on<K extends keyof IpcEvents>(k, cb): () => void }`. The channel names are whitelisted against `ipc.ts`.
  - **renderer:** `HashRouter` + `AppShell`, with nav = core screens (Projects, Jobs, Approvals, Settings) plus every `uiModules[].nav`, and routes from `uiModules[].routes`.
    - Settings screen: providers, a model per agent, keys with a "Test" button, the vault backend warning, and the PDF's plain disclosure *"Prompts, including unpublished ideas, go to the provider you choose."*
    - Jobs screen: live `ProgressLog` per job plus a "Run demo" button per module.
    - Approvals screen: lists pending `ApprovalCard`s.
  - **electron-builder.yml:**
    - `appId: org.libreresearcher.app`
    - `extraResources`: each `packages/feature-*/drizzle` and `packages/core/drizzle` → `migrations/<id>`
    - `asarUnpack`: `**/node_modules/{better-sqlite3,sqlite-vec*}/**`
    - targets: `nsis` (win), `dmg` (mac), `AppImage` + `deb` (linux)
    - `publish: github`

- [ ] **Step 1: Write failing tests:**
  - `test/ipc.test.ts`: unit test the pure `createIpcRouter({ vault, settings, worker })` from `src/main/ipc.ts`.
    - `keys:status` returns no key material.
    - `keys:set` returns the weak-backend warning through to the caller, and stores the key only after the user confirms (`allowWeak: true`).
    - Unknown channels are rejected.
  - `e2e/smoke.spec.ts` (Playwright `_electron.launch({ args: ['out/main/index.js'], env: { LR_FAKE_PORTS: '1', LR_FAKE_MODELS: '1', LR_E2E_PROJECT_DIR: tmp } })`):
    - The window title contains `LibreResearcher`.
    - The nav shows Literature, Ideas, Writing and Experiments.
    - Clicking "Run demo" for Literature makes an approval appear. Clicking Approve turns the job `succeeded`, and an audit row `demo.done` shows on the Jobs screen.
- [ ] **Step 2:** Run `pnpm test apps/desktop`. Expected: FAIL. Then run `pnpm --filter @libre/desktop build && pnpm --filter @libre/desktop e2e`. Expected: FAIL.
- [ ] **Step 3:** Implement per the Interfaces block. `LR_E2E_PROJECT_DIR` auto-opens that project on start, and `LR_FAKE_MODELS=1` passes `fake: true` to the registry.
- [ ] **Step 4:** Run `pnpm test && pnpm --filter @libre/desktop build && xvfb-run -a pnpm --filter @libre/desktop e2e` (on a Linux desktop session, plain `pnpm … e2e` is enough). Expected: PASS. Then run `pnpm dev` manually and check the window opens.
- [ ] **Step 5:** Commit `feat(desktop): electron shell, worker, typed IPC, settings, approvals, jobs`.

---

### Task 8: GitHub — CODEOWNERS, CI, release, PR template

**Files:**
- Create: `.github/CODEOWNERS`, `.github/pull_request_template.md`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`

**Interfaces:**
- CODEOWNERS (placeholders the user replaces):
  - `*` → `@P1-handle`
  - `/packages/contracts/` → `@P1-handle @P2-handle @P3-handle`
  - `/packages/feature-literature/` → `@P2-handle`
  - `/packages/feature-ideas/` and `/packages/feature-writing/` → `@P3-handle`
  - `/apps/`, `/packages/core/`, `/packages/ui/`, `/packages/feature-experiments/`, `/.github/` → `@P1-handle`
  - `/docs/plan/p2-literature.md` → `@P2-handle`
  - `/docs/plan/p3-ideas-writing.md` → `@P3-handle`
- `ci.yml`: on pull requests and pushes to `main`. Matrix `ubuntu-latest`, `windows-latest`, `macos-latest`:
  1. `pnpm/action-setup`, `actions/setup-node` with `node-version-file: .nvmrc`, cache pnpm
  2. `pnpm install --frozen-lockfile`
  3. `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`
  4. Ubuntu only: `xvfb-run -a pnpm --filter @libre/desktop e2e`
- `release.yml`: on tags `v*`, the same matrix runs `pnpm --filter @libre/desktop exec electron-builder --publish always` with `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` and `permissions: contents: write`. Builds are unsigned, with a comment noting SignPath (Windows) and the Apple account (macOS) from the PDF.
- PR template checklist:
  - Area
  - "Only touches my own folders, or contracts with all-3 approval"
  - "Migration generated with my package's `db:generate`"
  - "`pnpm lint && pnpm typecheck && pnpm test` pass"

- [ ] **Step 1:** Write the four files.
- [ ] **Step 2:** Validate. If `actionlint` is available, run `actionlint .github/workflows/*.yml` (expected: no output); otherwise run `npx --yes @action-validator/cli .github/workflows/ci.yml`.
- [ ] **Step 3:** Commit `ci: codeowners, cross-platform CI, tagged release builds`.

---

### Task 9: Planning docs and CLAUDE.md

**Files:**
- Create: `docs/architecture.md`, `docs/team/ownership.md`, `docs/team/workflow.md`, `docs/team/contracts.md`, `CLAUDE.md`
- Already written before Task 1 (only update if names changed during the build): `docs/plan/roadmap.md`, `docs/plan/p1-platform.md`, `docs/plan/p2-literature.md`, `docs/plan/p3-ideas-writing.md`
- Modify: `README.md` (what it is, a quickstart with `pnpm install` / `pnpm dev` / `LR_FAKE_PORTS=1 LR_FAKE_MODELS=1 pnpm dev`, and links to the docs)

**Content each file must carry:**
- `architecture.md`: a faithful text transcription of all 12 sections of `LibreReseacher.pdf` plus "The full flow" (13 steps). Each section gets a line naming its owning package.
- `ownership.md`: the ownership table from the spec, how to move a package between owners (edit CODEOWNERS only), and the swing item (`feature-ideas`).
- `workflow.md`:
  - Rules 1–5 from the spec
  - Branch naming `p1/…` `p2/…` `p3/…`, squash merge, rebase on `main` daily
  - Contract change procedure: additive only; a PR titled `contracts: …` needing all 3 approvals; consumers update in follow-up PRs in their own packages
  - Migrations: only `pnpm --filter <your pkg> db:generate`, and never edit a generated migration after it has merged
  - Lockfile conflict: take `main`'s version, then `pnpm install`
  - Working offline/without a teammate's code: `LR_FAKE_PORTS=1 LR_FAKE_MODELS=1`
- `contracts.md`: a table of every port (methods, provider, consumers, status of `fake` vs `real`) and every schema grouped by file, linking `packages/contracts/src/*`.
- `CLAUDE.md`: the project one-liner, the ownership table, rules 1–5 as imperative instructions ("Only edit files in packages you own unless the user says otherwise; never add a dependency between feature packages; never edit `apps/desktop/src/modules.worker.ts` or `modules.ui.ts`; contract changes are additive and need approval from both other owners"), and the commands.

- [ ] **Step 1:** Write all files.
- [ ] **Step 2:** Verify coverage. Every heading of the PDF (sections 1–12, The full flow) appears in `architecture.md`, and every PDF component box appears in exactly one of `p1-platform.md`, `p2-literature.md`, `p3-ideas-writing.md`. Port names in those files match `packages/contracts/src/ports.ts`. Run `pnpm lint`. Expected: exit 0.
- [ ] **Step 3:** Move `LibreReseacher.pdf` to `docs/LibreResearcher.pdf` and commit it, so teammates have the original. Then commit `docs: architecture, team rules, roadmap, per-area plans, CLAUDE.md`.

---

### Task 10: Conflict drill (proves the split works)

**Files:** none kept. This uses two throwaway branches, which are deleted afterwards.

- [ ] **Step 1:** From the scaffolding branch, create `drill/p2`. Add `lit_drill` to `feature-literature/src/db/schema.ts`, run `pnpm --filter @libre/feature-literature db:generate`, add a `Drill` route to `literatureUI` and a `literature.drill` job, then commit.
- [ ] **Step 2:** From the same base, create `drill/p3` and do the same in `feature-writing` (`wr_drill`, `writing.drill`), then commit.
- [ ] **Step 3:** Create `drill/merge` from the base and run `git merge --no-edit drill/p2 && git merge --no-edit drill/p3`. Expected: both merges succeed with no conflicts.
- [ ] **Step 4:** On `drill/merge`, run `pnpm test && pnpm --filter @libre/desktop build && xvfb-run -a pnpm --filter @libre/desktop e2e`. Expected: PASS, and both drill nav entries render.
- [ ] **Step 5:** Run `git checkout p1/scaffolding && git branch -D drill/p2 drill/p3 drill/merge`. Record the result in one line in `docs/team/workflow.md` ("Conflict drill passed on <date>") and commit.
