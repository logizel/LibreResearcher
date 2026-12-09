# LibreResearcher

An open-source desktop app (Electron, TypeScript, pnpm monorepo) that takes a researcher from a topic to a submission-ready paper: eight agents, a local SQLite project per researcher, on-device PDF processing, and strict checks that nothing in the paper is made up. The code is split into areas (platform, literature, ideas, writing, experiments) that plug into the app without knowing about each other; the rules below keep it that way.

## Areas

| Area | Folders |
|---|---|
| Platform | `apps/desktop`, `packages/core`, `packages/ui`, `.github` |
| Literature | `packages/feature-literature` |
| Ideas | `packages/feature-ideas` |
| Writing | `packages/feature-writing` |
| Experiments | `packages/feature-experiments` |
| Shared | `packages/contracts` |

## Rules

1. **Never add a dependency between feature packages.** A feature package may never list another `@libre/feature-*` in its `package.json` or import one (by name or relative path). `pnpm lint` enforces exactly that, and nothing more. By convention, also depend only on `@libre/contracts`, `@libre/core` and `@libre/ui`. Read another area's data through a port in `ctx.ports` (`PassagesPort`, `PapersPort`, `EvidencePort`, `SearchPort`, `EmbedPort`, `IdeasPort`, `RunsPort`). To start another area's job, use `ctx.enqueue(key, sharedJob(...))`.
2. **Change `apps/desktop/src/modules.worker.ts` and `apps/desktop/src/modules.ui.ts` only to add a module.** They list the four feature modules. Features plug in through their own `src/worker.ts` (a `FeatureModule`) and `src/renderer.tsx` (a `FeatureUI`).
3. **Prefer additive contract changes.** In `packages/contracts`, prefer adding to renaming or removing; a rename or removal must update every area that uses it in the same change. A new context member or port method should be optional at first. See "Changing a contract" below.
4. **Keep the database split by area.** Tables start with the area prefix: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. No foreign keys across prefixes. Create migrations only with `pnpm --filter <package> db:generate`, and never edit a migration that has been merged.
5. **Never put an API key or a source key (`ctx.secret`) in a project file, a log, an IPC reply or an error that gets stored.** Copy only `error.message` into audit entries, progress or approvals.
6. **Do not add packages casually.** The packages that M1 needs are installed, with shared versions in the `catalog` of `pnpm-workspace.yaml` (write `"catalog:"` in a `package.json`). Later plans need a few more. Dependencies go in the package that uses them. A package with native code must also be added to `apps/desktop` and its `electron-builder.yml`.

## Commands

```bash
pnpm install                              # install, and build better-sqlite3 for Electron
pnpm dev                                  # run the app
pnpm lint                                 # Biome, plus the check that feature packages do not import each other
pnpm typecheck                            # types in every package
pnpm test                                 # all tests, run inside Electron
pnpm test packages/core                   # tests of one folder
pnpm test --project feature-literature    # tests of one package (names: contracts, core, ui, desktop, scripts, feature-literature, feature-ideas, feature-writing, feature-experiments)
pnpm build                                # build everything
pnpm --filter @libre/desktop e2e          # end-to-end test (run pnpm build first; needs a screen)
pnpm --filter <package> db:generate       # new migration for one package
```

Run `pnpm lint && pnpm typecheck && pnpm test` before every PR. `pnpm test feature-writing` (a bare name) and `pnpm test packages` find no tests; use a folder path or `--project`.

## Conventions

- Strict TypeScript, Biome formatting (single quotes, no semicolons, 100 columns), run by a pre-commit hook. Do not hand-format.
- Feature package layout: `src/worker.ts`, `src/renderer.tsx`, `src/jobs/`, `src/screens/`, `src/db/schema.ts`, `src/migrations.ts`, `drizzle/`. To start a job, copy a small real one, such as `packages/feature-literature/src/jobs/importPapers.ts`.
- Screens read data with `useFeatureCall` from `@libre/ui`, which calls a query in the module's `queries`. Files reach a screen only through `ctx.readFile` in a query.
- CSS class names start with the area's prefix: `lit-`, `idea-`, `wr-`, `exp-`, `app-` (desktop), `lr-` (`@libre/ui`).
- `src/renderer.tsx` and everything it imports must never touch Node, `@libre/core`, `better-sqlite3` or drizzle. Each package's `test/renderer-safety.test.ts` checks it.
- Use `generateText` with `Output.object` for structured model output. `generateObject` is deprecated.
- Write plain English in docs and comments: short sentences, concrete examples.

## Job handlers

A handler runs again from the top after every approval, retry and resume. So:

1. **Safe to repeat.** Skip finished work with `ctx.getCheckpoint()` / `ctx.checkpoint()`. Put `ctx.audit(...)` right next to `ctx.checkpoint(...)`.
2. **Stable ids.** Derive row ids from something fixed, such as `${ctx.jobId}:${n}`, and insert with `onConflictDoNothing()`.
3. **Never swallow the approval pause.** `ctx.approval(key, ...)` throws to pause. Rethrow what you did not expect. An answered key always gives the same answer; ask again with a new key (`plan#2`).
4. **Parse edits.** An `edited` outcome's `value` is untyped: parse it with Zod and throw a clear error if it is wrong.
5. **Pass `ctx.signal`** to every model call (`abortSignal`), `fetch` and child process. Check `ctx.signal.aborted` between port calls and before writes in long loops.
6. **`ctx.enqueue(key, request)`**: the same key in the same job always means the same new job. Use a fixed key, such as `screen:${paper.id}`. At most 1000 jobs per job and 10 levels deep.
7. **Jobs run side by side** (3 by default, 1 to 8 in Settings) on one thread and one database connection. Never keep a transaction open across an `await`, never assume order between jobs, and never block the thread with long computation.
8. **Limits:** `maxSteps` 200 (per job, counted by `ctx.step()`, call it once per model call or page), `maxMs` 30 minutes per run, `maxAttempts` 3. Change them in `limits` on the handler.
9. **Models:** `ctx.models.forAgent(id)` returns a list of `{ ref, model }`. Put `ref` in audits. Only `claimChecker` (exactly 2) and `gapFinder` (1 or more) have a fixed count.

## Queries and screens

A query is a quick function in the worker that a screen calls with `useFeatureCall` or `featureCall`. Use a job for long work.

- 30 second limit (`maxMs` to change it). Do not block the thread.
- After a write, call `ctx.dataChanged(topic?)`, or open screens stay old.
- Return plain data: objects, arrays, text, numbers, `Uint8Array`.
- Write only to your own tables. No approvals, checkpoints or `enqueue` in a query; a screen starts a job with `invoke('jobs:enqueue', ...)`.
- A screen never opens a file by path. Read it in a query with `ctx.readFile(path)`, which only reads inside the project folder.
- Source keys: `ctx.secret('core' | 'semanticScholar' | 'zotero')`. Settings: `ctx.settings`. Add new ones in `packages/contracts/src/sources.ts`. Read them when needed; do not keep them.
- Load a screen that uses PDF.js lazily (`lazy(() => import(...))`), since PDF.js needs a browser page on import.

## Changing a contract

Adding is safe in `packages/contracts` alone; the area that uses it can follow later:

| You add | Files in `packages/contracts/src` |
|---|---|
| A request channel | `ipc.ts` (`IpcInvoke`, `IpcRequestSchemas`), `channels.ts` |
| An event | `ipc.ts` (`IpcEvents`), `channels.ts` |
| A `JobContext` or `QueryContext` member | `module.ts`, optional (`name?`) |
| A port | `ports.ts` (interface, `Ports`, `PORT_NAMES`), and the fake in `testing/fakePorts.ts` |
| A method of a port | `ports.ts`, optional, and the fake |
| An agent id | `platform.ts` (`AgentIdSchema`, `AGENT_LABELS`) |
| A source key or setting | `sources.ts` |
| A shared job | `jobs.ts` |

A required field, a new module id, a new provider kind, or a new job or approval status needs the using area changed in the same PR.

## Migrations

- Change `src/db/schema.ts` in the package, then run `pnpm --filter <package> db:generate` and commit the new `drizzle/` files.
- Do not remove one table and add another in the same run: the tool asks whether it was a rename and waits for a key. Add first, generate, then remove and generate again.
- Each module tracks its own migrations in `__drizzle_migrations_<module>`.

## Where to read more

- `docs/architecture.md`: the requirements, as text, with notes on what is built.
- `docs/experiments.md`: the experiment folder format, the sandbox and the image.
