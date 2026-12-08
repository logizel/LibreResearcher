# How to work on the code

Read this once. [setup.md](setup.md) gets your computer ready.

The code is split into areas (platform, literature, ideas, writing, experiments) that plug into the app without knowing about each other. Five rules keep it that way.

## The five rules

1. **Contracts first.** Every shared data shape and every interface between areas lives in `packages/contracts`. See [Changing a contract](#changing-a-contract).
2. **No central files to edit.** Each feature package exports one `FeatureModule` (worker side, `src/worker.ts`) and one `FeatureUI` (window side, `src/renderer.tsx`). Each bundles its own tables, migrations, jobs, queries, tools, screens and nav entries. Two files list the modules: `apps/desktop/src/modules.worker.ts` and `apps/desktop/src/modules.ui.ts`. They change only when a module is added. (There are two so the window never loads database code.)
3. **Feature packages never import each other.** To read another area's data, use a port. The ports are `PassagesPort`, `PapersPort`, `EvidencePort`, `SearchPort`, `EmbedPort` (all from literature), `IdeasPort` (from ideas) and `RunsPort` (from experiments). See [contracts.md](contracts.md#ports). `pnpm lint` runs `scripts/check-boundaries.mjs`. It fails if a feature package lists another `@libre/feature-*` package in its `package.json`, or imports another feature package (by name or by a relative path). CI fails too. It does **not** check which other packages you use. By convention, a feature package depends only on `@libre/contracts`, `@libre/core` and `@libre/ui`: keep to that.
4. **The database is split by area.** Table names start with the area's prefix: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. Each package has its own `src/db/schema.ts`, `drizzle.config.ts` and `drizzle/` migrations folder. No foreign keys between prefixes: refer to another area's rows by id only.
5. **Repo hygiene.** Code is formatted automatically before every commit (lefthook runs Biome), so there are no whitespace diffs. The packages that M1 needs are installed, so the lockfile rarely changes. Versions of shared packages are in one place, the `catalog` in `pnpm-workspace.yaml`. In a `package.json`, write `"catalog:"` as their version. Branches are short-lived and squash-merged.

## Everyday flow

1. Start from fresh `main`: `git switch main && git pull`.
2. Make a short-lived branch named after the area and topic, such as `literature/screening-batches`.
3. Commit small. The pre-commit hook formats your files.
4. Before you push, run `pnpm lint && pnpm typecheck && pnpm test`.
5. Push, open a PR and fill in the PR template.
6. Merge with **Squash and merge**. Delete the branch.
7. **Rebase on `main` every day**, so your branch never drifts far:

   ```bash
   git fetch origin
   git rebase origin/main
   git push --force-with-lease
   ```

## Changing a contract

Contracts are what every area builds on, so change them with care.

1. Prefer adding: a new schema, a new optional field, a new IPC channel. Renaming or removing something means updating every area that uses it in the same PR.
2. Keep a contract change in its own commit, titled `contracts: <what>`, so it is easy to review.

What to change for each kind. All of these pass `pnpm typecheck` and `pnpm test` with changes in `packages/contracts` only, so the area that uses them can follow later:

| You add | Files in `packages/contracts/src` | Until the area builds it |
|---|---|---|
| A request channel | `ipc.ts` (`IpcInvoke` and `IpcRequestSchemas`), `channels.ts` | It answers "not available yet" |
| An event | `ipc.ts` (`IpcEvents`), `channels.ts` | Nobody sends it |
| A member of `JobContext` or `QueryContext` | `module.ts`. **It must be optional (`name?`)** | It is `undefined`, so callers write `ctx.name?.()` |
| A port | `ports.ts` (interface, `Ports`, `portNames`), `testing/fakePorts.ts` | Calls fail with `PortUnavailableError`, or use the fake |
| A method of an existing port | `ports.ts`. **It must be optional.** Also the fake | It is `undefined` |
| An agent id | `platform.ts` (`AgentIdSchema` and `AGENT_LABELS`) | The Settings screen shows it at once |
| A source key or a setting | `sources.ts` (the schema and the labels) | The Settings screen shows it at once |
| A shared job | `jobs.ts` | It fails by itself with "not available yet" |

An optional member may become required later, in a PR that also builds it.

**What cannot be done that way.** These need the change in the area that uses them, in the same PR:

- A required field in a schema that others already fill in, and a required member or port method.
- A new module id. `apps/desktop` must list the module and ship its migrations.
- A new provider type (`ProviderConfig.kind`). `packages/core` must know how to call it.
- A new job status or approval status. The runner must know when it applies.

**Tests.** Put the test for something new in the file of its area: `test/literature.test.ts`, `test/ideas.test.ts` and so on, or in its own file. Two contract PRs that add to the **end of the same file** conflict, even for unrelated things. It is easy to fix: keep both blocks.

## Database migrations

- Change the tables in the package's own `src/db/schema.ts`, keeping its prefix.
- Create the migration with **that package's command**:

  ```bash
  pnpm --filter @libre/feature-literature db:generate
  pnpm --filter @libre/feature-ideas db:generate
  pnpm --filter @libre/feature-writing db:generate
  pnpm --filter @libre/feature-experiments db:generate
  pnpm --filter @libre/core db:generate
  ```

  If nothing changed it says "No schema changes, nothing to migrate".
- **Do not replace a table in one step.** If you remove one table and add another in the same run, the tool asks whether you renamed it, and waits for a key. A script or AI assistant cannot answer. Add the new table and run the command. Then remove the old table and run it again.
- Commit the new files in the package's `drizzle/` folder.
- **Never edit a generated migration after it has been merged.** Projects on researchers' computers have already applied it. Make a new migration instead.
- Each module tracks its migrations in its own table, `__drizzle_migrations_<module>`, so migrations of different areas never share a journal file.
- If a module's migration fails when a project opens, the error names that module, and its tables are rolled back.
- Do not run the root `pnpm db:generate` unless you mean to regenerate every package.

## The lockfile (`pnpm-lock.yaml`)

If it conflicts while you rebase, do not edit it by hand. Take `main`'s version and let pnpm add your changes back:

```bash
git checkout origin/main -- pnpm-lock.yaml
pnpm install
git add pnpm-lock.yaml
git rebase --continue
```

This is the rebase case (the one in the everyday flow). If it conflicts in a `git merge` instead, run the first three commands, then finish with `git commit` instead of `git rebase --continue`. Both give a lockfile that passes `pnpm install --frozen-lockfile`. A conflict is most likely when two new packages sort next to each other. Other edits to the same lines can conflict too. Often git merges the file alone.

## Working without API keys

```bash
pnpm dev:fake
```

This runs `pnpm dev` with two switches set (through `cross-env`, so it works on Windows too):

- **`LR_FAKE_MODELS=1`**: every agent gets an offline fake model. No key is read or needed. It answers `fake response` to everything. (The Settings screen and key storage still work.)
- **`LR_FAKE_PORTS=1`**: **every** port is a fake with fixture data from `@libre/contracts/testing`. The areas' own ports are not even built, so a half-finished port in another area cannot stop you.

With `pnpm dev`, the areas' real ports are used. Use it to see all the areas working together. In your own tests, call `createFakePorts()`.

Both switches are ignored by an installed (packaged) app. They are for development only.

To start the app without them, use `pnpm dev`.

Development has its own profile, named `LibreResearcher Dev`. `pnpm dev` and `pnpm dev:fake` never touch the settings and keys of an installed LibreResearcher, and both can run at the same time.

## One-time GitHub setup

The repository already exists on GitHub. To protect `main` (Settings, Branches, add a rule for `main`, or a ruleset):

- Require a pull request before merging.
- Require status checks: `check (ubuntu-latest)`, `check (windows-latest)` and `check (macos-latest)`. They appear in the list after CI has run once.

## Releasing

1. Set `version` in `apps/desktop/package.json` (for example `0.1.0`) and merge it.
2. Tag the commit with the same number and push the tag: `git tag v0.1.0 && git push origin v0.1.0`. The tag must be `v` plus the app version, or the release stops at once.
3. `.github/workflows/release.yml` runs the same checks as CI, then builds installers on Windows, macOS and Linux into a **draft** release.
4. When all installers are there, open the draft on GitHub, read it, and **publish it by hand**. The auto-updater only sees published releases.
5. Installed apps look for a published release at the start and every six hours (`src/main/updater.ts`). They download it in the background and ask once: **Restart now** or **Later**. Later installs it when the app quits. Failures (offline, an unsigned Mac app) are only logged. To test it, install the previous release, publish the new one, and start the old app: it must ask within a minute.

## Known limits (read before you promise anything)

- **Unsigned installers show warnings.** Windows SmartScreen and macOS Gatekeeper both complain. Signing is set up in `release.yml` and needs the certificates (see [releases.md](releases.md)).
- **macOS is built only for the chip of the GitHub runner** (`macos-latest`, Apple silicon). Intel Macs are not covered yet. The first dmg has not been tested on a real Mac.
- **Auto-update on macOS needs a signed app.** It will not work until signing exists.
- **Untested so far:** the GitHub workflows (CI, release) have never run on GitHub; Windows and macOS have not been tried; the Linux `.deb` installer has not been built or run; real keyrings (macOS Keychain, Windows, GNOME Keyring, KWallet) and real model providers have not been tried. Everything has been run on Linux with fakes.
- **API keys are hidden only in errors.** The app removes keys from error messages. Source keys are also removed from what jobs and queries save or show through their context. It does not rewrite successful model answers, so a hostile server that echoes your key in a good answer would have it stored. Do not point the app at servers you do not trust.
- **No image decoding with `sharp` on Linux.** It crashes the whole Electron process (electron#46323). Text embeddings are fine. Do not use image models from `@huggingface/transformers` (they decode with `sharp`); show images with PDF.js in the page instead.
- **Unit tests run as plain Node; the app's worker does not.** `pnpm test` runs Electron as Node, but jobs and queries run in Electron's utility process, where `process.type` is `'utility'`. A library that checks it can act differently in the app: PDF.js thought it ran in a browser, and no paper could be processed (see [m2-checkpoint.md](../plan/m2-checkpoint.md)). Try new libraries in the app too: `apps/desktop/e2e/integration.spec.ts` runs the literature jobs there.
- **Queries and jobs share one thread.** Heavy computing in one of them holds up all the others. Local models must run in `localModelThread` (see [writing-jobs](writing-jobs.md#running-local-models-embeddings-rerankers)); the literature area's embedder and reranker do not yet.
- **Jobs run at the same time** (3 by default, 1 to 8 in Settings), but in one thread. See [writing-jobs](writing-jobs.md#jobs-run-at-the-same-time).
