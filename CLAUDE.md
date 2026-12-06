# LibreResearcher

An open-source desktop app (Electron, TypeScript, pnpm monorepo) that takes a researcher from a topic to a submission-ready paper: eight agents, a local SQLite project per researcher, on-device PDF processing, and strict checks that nothing in the paper is made up. Three people build it in parallel, so the rules below exist to keep their work from conflicting.

## Who owns what

| Owner | Folders |
|---|---|
| P1 (platform) | `apps/desktop`, `packages/core`, `packages/ui`, `packages/feature-experiments`, `.github` |
| P2 (literature) | `packages/feature-literature` |
| P3 (ideas, writing) | `packages/feature-ideas`, `packages/feature-writing` |
| All three | `packages/contracts` |

Everything not listed (root files, `docs/`, `scripts/`) is P1's. `pnpm-lock.yaml` has no owner. The source of truth is `.github/CODEOWNERS`. Details: `docs/team/ownership.md`.

## Rules

1. **Only edit files in the packages the user owns, unless the user says otherwise.** Ask which person the user is if it is not clear. If a task needs a change in someone else's folder, say so instead of making it.
2. **Never add a dependency between feature packages.** A feature package may never list another `@libre/feature-*` in its `package.json` or import one (by name or relative path). `pnpm lint` enforces exactly that, and nothing more. By convention, also depend only on `@libre/contracts`, `@libre/core` and `@libre/ui`. Read another area's data through a port in `ctx.ports` (`PassagesPort`, `PapersPort`, `EvidencePort`, `SearchPort`, `EmbedPort`, `IdeasPort`, `RunsPort`). To start another area's job, use `ctx.enqueue(key, sharedJob(...))`.
3. **Never edit `apps/desktop/src/modules.worker.ts` or `apps/desktop/src/modules.ui.ts`.** They list the four feature modules and were written once. Features plug in through their own `src/worker.ts` (a `FeatureModule`) and `src/renderer.tsx` (a `FeatureUI`).
4. **Contract changes are additive and need approval from both other owners.** In `packages/contracts`, add things; never rename or remove. A new context member or port method must be optional at first. Use a separate PR titled `contracts: ...`. `docs/team/workflow.md` lists which files to change for each kind. Consumers update in follow-up PRs in their own packages.
5. **Keep the database split by owner.** Tables start with the area prefix: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. No foreign keys across prefixes. Create migrations only with `pnpm --filter <your package> db:generate`, and never edit a migration that has been merged.
6. **Never put an API key or a source key (`ctx.secret`) in a project file, a log, an IPC reply or an error that gets stored.** Copy only `error.message` into audit entries, progress or approvals.
7. **Do not add packages casually.** The packages that M1 needs are installed, with shared versions in the `catalog` of `pnpm-workspace.yaml` (write `"catalog:"` in a `package.json`). Later plans need a few more. Dependencies go in the package that uses them. A package with native code must also be added to `apps/desktop` and its `electron-builder.yml`, so ask P1.

Approval needed on a PR: your own folders, none; someone else's folder, that owner; `packages/contracts`, both other people. It is enforced by the `ownership` status check, not by GitHub's code-owner review. See `docs/team/workflow.md`.

## Commands

```bash
pnpm install                              # install, and build better-sqlite3 for Electron
pnpm dev                                  # run the app
pnpm dev:fake                             # run with fake models, and fakes for every port (no keys, no teammate code)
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
- Feature package layout: `src/worker.ts`, `src/renderer.tsx`, `src/jobs/`, `src/screens/`, `src/db/schema.ts`, `src/migrations.ts`, `drizzle/`. Copy the demo job in `src/jobs/demo.ts`. Nothing outside the package depends on it, so delete it when real jobs exist.
- Screens read data with `useFeatureCall` from `@libre/ui`, which calls a query in the module's `queries`. Read `docs/team/queries-and-screens.md` first. Files reach a screen only through `ctx.readFile` in a query.
- CSS class names start with the area's prefix: `lit-`, `idea-`, `wr-`, `exp-`, `app-` (desktop), `lr-` (`@libre/ui`).
- `src/renderer.tsx` and everything it imports must never touch Node, `@libre/core`, `better-sqlite3` or drizzle. Each package's `test/renderer-safety.test.ts` checks it.
- Writing a job handler: read `docs/team/writing-jobs.md` first. Handlers re-run from the start after an approval, so they must be safe to repeat.
- Use `generateText` with `Output.object` for structured model output. `generateObject` is deprecated.
- Write plain English in docs and comments: short sentences, concrete examples.

## Where to read more

- `docs/architecture.md`: the requirements, as text, with notes on what is built.
- `docs/experiments.md`: the experiment folder format, the sandbox and the image.
- `docs/team/`: `setup.md`, `ownership.md`, `workflow.md`, `contracts.md`, `writing-jobs.md`, `queries-and-screens.md`.
- `docs/plan/roadmap.md` and one plan file per person.
