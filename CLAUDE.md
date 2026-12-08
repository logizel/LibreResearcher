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
3. **Prefer additive contract changes.** In `packages/contracts`, prefer adding to renaming or removing; a rename or removal must update every area that uses it in the same change. A new context member or port method should be optional at first. `docs/team/workflow.md` lists which files to change for each kind.
4. **Keep the database split by area.** Tables start with the area prefix: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. No foreign keys across prefixes. Create migrations only with `pnpm --filter <package> db:generate`, and never edit a migration that has been merged.
5. **Never put an API key or a source key (`ctx.secret`) in a project file, a log, an IPC reply or an error that gets stored.** Copy only `error.message` into audit entries, progress or approvals.
6. **Do not add packages casually.** The packages that M1 needs are installed, with shared versions in the `catalog` of `pnpm-workspace.yaml` (write `"catalog:"` in a `package.json`). Later plans need a few more. Dependencies go in the package that uses them. A package with native code must also be added to `apps/desktop` and its `electron-builder.yml`.

## Commands

```bash
pnpm install                              # install, and build better-sqlite3 for Electron
pnpm dev                                  # run the app
pnpm dev:fake                             # run with fake models, and fakes for every port (no keys needed)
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
- Feature package layout: `src/worker.ts`, `src/renderer.tsx`, `src/jobs/`, `src/screens/`, `src/db/schema.ts`, `src/migrations.ts`, `drizzle/`. The demo jobs are deleted; copy a small real job instead (see `docs/team/writing-jobs.md`).
- Screens read data with `useFeatureCall` from `@libre/ui`, which calls a query in the module's `queries`. Read `docs/team/queries-and-screens.md` first. Files reach a screen only through `ctx.readFile` in a query.
- CSS class names start with the area's prefix: `lit-`, `idea-`, `wr-`, `exp-`, `app-` (desktop), `lr-` (`@libre/ui`).
- `src/renderer.tsx` and everything it imports must never touch Node, `@libre/core`, `better-sqlite3` or drizzle. Each package's `test/renderer-safety.test.ts` checks it.
- Writing a job handler: read `docs/team/writing-jobs.md` first. Handlers re-run from the start after an approval, so they must be safe to repeat.
- Use `generateText` with `Output.object` for structured model output. `generateObject` is deprecated.
- Write plain English in docs and comments: short sentences, concrete examples.

## Where to read more

- `docs/architecture.md`: the requirements, as text, with notes on what is built.
- `docs/experiments.md`: the experiment folder format, the sandbox and the image.
- `docs/team/`: `setup.md`, `workflow.md`, `contracts.md`, `writing-jobs.md`, `queries-and-screens.md`, `releases.md`.
- `docs/plan/roadmap.md`: milestones and what is built.
