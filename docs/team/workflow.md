# How we work together

Read this once. [ownership.md](ownership.md) says who owns what. [setup.md](setup.md) gets your computer ready.

## The goal

Three people build in parallel. We do not want merge conflicts, waiting on each other, or breaking each other's work. Five rules make that true.

## The five rules

1. **Contracts first, and only add.** Every shared data shape and every interface between areas lives in `packages/contracts`. You may add things there. You may not rename or remove them. See [Changing a contract](#changing-a-contract).
2. **No central files to edit.** Each feature package exports one `FeatureModule` (worker side, `src/worker.ts`) and one `FeatureUI` (window side, `src/renderer.tsx`). Each bundles its own tables, migrations, jobs, queries, tools, screens and nav entries. Two files list the modules, written once during setup: `apps/desktop/src/modules.worker.ts` and `apps/desktop/src/modules.ui.ts`. **Nobody edits them.** (There are two so the window never loads database code.)
3. **Feature packages never import each other.** To read another area's data, use a port. The ports are `PassagesPort`, `PapersPort`, `EvidencePort`, `SearchPort`, `EmbedPort` (all from literature), `IdeasPort` (from ideas) and `RunsPort` (from experiments). See [contracts.md](contracts.md#ports). `pnpm lint` runs `scripts/check-boundaries.mjs`. It fails if a feature package lists another `@libre/feature-*` package in its `package.json`, or imports another feature package (by name or by a relative path). CI fails too. It does **not** check which other packages you use. By convention, a feature package depends only on `@libre/contracts`, `@libre/core` and `@libre/ui`: keep to that.
4. **The database is split by owner.** Table names start with the area's prefix: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. Each package has its own `src/db/schema.ts`, `drizzle.config.ts` and `drizzle/` migrations folder. No foreign keys between prefixes: refer to another area's rows by id only.
5. **Repo hygiene.** Code is formatted automatically before every commit (lefthook runs Biome), so there are no whitespace diffs. The packages that M1 needs are installed, so the lockfile rarely changes. Versions of shared packages are in one place, the `catalog` in `pnpm-workspace.yaml`. In a `package.json`, write `"catalog:"` as their version. Branches are short-lived and squash-merged.

## Who must approve a pull request

| What your PR touches | Who must approve |
|---|---|
| Only your own folders | Nobody. CI and the `ownership` check must pass, then you merge. |
| Someone else's folder | That folder's owner. |
| `packages/contracts` | **Both other people.** |
| `pnpm-lock.yaml` | Nobody (it has no owner on purpose) |

Rules for a PR that touches several areas: each changed file is checked on its own, so you need the approvals for all of them.

**How it is enforced.** Not by GitHub's own "code owner review". That rule accepts any one owner and does not let you approve your own PR, so it cannot express this. Instead, the workflow `.github/workflows/ownership.yml` runs `scripts/check-ownership.mjs`. It reads `.github/CODEOWNERS` and the PR's reviews, and sets a status called **`ownership`**. Branch protection requires that status.

**What it is for.** It prevents accidents. It does not stop someone who wants to get around it: a person with push access can set the status by hand or change the workflow. We trust each other.

**Reviewing a PR from a fork.** A review on a fork's PR cannot update the status by itself (GitHub gives that run a read-only token). After you **approve** (or dismiss a review) on a fork PR, run the check by hand:

1. Go to the repository's **Actions** tab, then **Ownership**.
2. Click **Run workflow**, keep the branch as `main`, and enter the PR number.

New pushes to the PR are checked automatically. Until you run it by hand, the old status stays.

## Everyday flow

1. Start from fresh `main`: `git switch main && git pull`.
2. Make a short-lived branch named after your area: `p1/<topic>`, `p2/<topic>`, `p3/<topic>`.
3. Commit small. The pre-commit hook formats your files.
4. Before you push, run `pnpm lint && pnpm typecheck && pnpm test`.
5. Push, open a PR. Fill in the PR template. Get approvals if you touched someone else's folder.
6. Merge with **Squash and merge**. Delete the branch.
7. **Rebase on `main` every day**, so your branch never drifts far:

   ```bash
   git fetch origin
   git rebase origin/main
   git push --force-with-lease
   ```

## Changing a contract

Contracts are the only place where all three of us can step on each other, so there is a procedure.

1. Only add. A new schema, a new optional field, a new IPC channel. Never rename or remove: that breaks code in someone else's folder.
2. Make the change in its own PR, **titled `contracts: <what>`**. It touches only `packages/contracts` (and its tests).
3. The `ownership` check needs approval from **both other people**. Ask them in the PR.
4. Merge. **Then** each consumer updates their own code in a follow-up PR in their own package. Nobody edits another person's package to adapt it.

What to change for each kind. All of these pass `pnpm typecheck` and `pnpm test` with changes in `packages/contracts` only (tried on 2026-12-02, all of them together):

| You add | Files in `packages/contracts/src` | Until the owner builds it |
|---|---|---|
| A request channel | `ipc.ts` (`IpcInvoke` and `IpcRequestSchemas`), `channels.ts` | It answers "not available yet" |
| An event | `ipc.ts` (`IpcEvents`), `channels.ts` | Nobody sends it |
| A member of `JobContext` or `QueryContext` | `module.ts`. **It must be optional (`name?`)** | It is `undefined`, so callers write `ctx.name?.()` |
| A port | `ports.ts` (interface, `Ports`, `portNames`), `testing/fakePorts.ts` | Calls fail with `PortUnavailableError`, or use the fake |
| A method of an existing port | `ports.ts`. **It must be optional.** Also the fake | It is `undefined` |
| An agent id | `platform.ts` (`AgentIdSchema` and `AGENT_LABELS`) | The Settings screen shows it at once |
| A source key or a setting | `sources.ts` (the schema and the labels) | The Settings screen shows it at once |
| A shared job | `jobs.ts` | It fails by itself with "not available yet" |

An optional member may become required later, in a PR that also has the owner's change.

**What cannot be done that way.** The PR must include the other owner's change, with that owner's approval:

- A required field in a schema that others already fill in, and a required member or port method.
- A new module id. `apps/desktop` must list the module and ship its migrations.
- A new provider type (`ProviderConfig.kind`). `packages/core` must know how to call it.
- A new job status or approval status. The runner must know when it applies.

**Tests.** Put the test for something new in the file of its area: `test/literature.test.ts`, `test/ideas.test.ts` and so on, or in its own file. Two contract PRs that add to the **end of the same file** conflict, even for unrelated things. It is easy to fix: keep both blocks. Merge contract PRs one at a time, and rebase the second one after the first merges.

## Database migrations

- Change your tables in your own `src/db/schema.ts`, keeping your prefix.
- Create the migration with **only your own package's command**:

  ```bash
  pnpm --filter @libre/feature-literature db:generate     # P2
  pnpm --filter @libre/feature-ideas db:generate          # P3
  pnpm --filter @libre/feature-writing db:generate        # P3
  pnpm --filter @libre/feature-experiments db:generate    # P1
  pnpm --filter @libre/core db:generate                   # P1
  ```

  If nothing changed it says "No schema changes, nothing to migrate".
- **Do not replace a table in one step.** If you remove one table and add another in the same run, the tool asks whether you renamed it, and waits for a key. A script or AI assistant cannot answer. Add the new table and run the command. Then remove the old table and run it again.
- Commit the new files in your package's `drizzle/` folder.
- **Never edit a generated migration after it has been merged.** Projects on researchers' computers have already applied it. Make a new migration instead.
- Each module tracks its migrations in its own table, `__drizzle_migrations_<module>`, so migrations from different people never share a journal file.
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

This is the rebase case (the one in the everyday flow). If it conflicts in a `git merge` instead, run the first three commands, then finish with `git commit` instead of `git rebase --continue`. Both were tried in the 2026-12-02 drill and both gave a lockfile that passes `pnpm install --frozen-lockfile`. A conflict is most likely when two new packages sort next to each other. Other edits to the same lines can conflict too. Often git merges the file alone.

## Working without API keys or a teammate's code

```bash
pnpm dev:fake
```

This runs `pnpm dev` with two switches set (through `cross-env`, so it works on Windows too):

- **`LR_FAKE_MODELS=1`**: every agent gets an offline fake model. No key is read or needed. It answers `fake response` to everything. (The Settings screen and key storage still work.)
- **`LR_FAKE_PORTS=1`**: **every** port is a fake with fixture data from `@libre/contracts/testing`. The areas' own ports are not even built, so a half-finished port of a teammate cannot stop you.

With `pnpm dev`, the areas' real ports are used. Use it to see your work together with everyone else's. In your own tests, call `createFakePorts()`.

Both switches are ignored by an installed (packaged) app. They are for development only.

To start the app without them, use `pnpm dev`.

Development has its own profile, named `LibreResearcher Dev`. `pnpm dev` and `pnpm dev:fake` never touch the settings and keys of an installed LibreResearcher, and both can run at the same time.

## One-time GitHub setup (P1, in this order)

The repository already exists on GitHub, so there is nothing to create. Do these steps once.

1. **Push the branch.** `git push -u origin p1/scaffolding`.
2. **Open a pull request and merge it into `main`.** The `ownership` check only starts working once `ownership.yml` is on `main`, because it always runs the copy from `main`. `main` has no protection yet, so you can merge freely. The CI checks run on this PR. **No `ownership` check runs on it**, because `ownership.yml` is not on `main` yet.
3. **Replace the placeholders in `.github/CODEOWNERS`.** Change every `@P1-handle`, `@P2-handle` and `@P3-handle` to the real GitHub usernames of P1, P2 and P3 (single users only: not teams, not emails). Do this in a second PR and merge it. Ask your teammates for their usernames beforehand. `ownership.yml` is on `main` by now, so it runs on this PR and **reports a failure because of the placeholders**. That is expected. `main` is still unprotected, so you can merge anyway. This run is also what makes the name `ownership` appear in the list in the next step (the `check (...)` names appeared after the first PR).
4. **Protect `main`** (Settings, Branches, add a rule for `main`, or a ruleset). Use **exactly** the settings in the comment at the top of `.github/CODEOWNERS`, and no more:
   - Require a pull request before merging, with required approvals set to **0**.
   - Require status checks: `check (ubuntu-latest)`, `check (windows-latest)`, `check (macos-latest)` and `ownership`.
   - "Require review from Code Owners": **off**.
   - "Require branches to be up to date before merging": **off**.

   Why those: GitHub's code-owner rule would block people from merging in their own folders, and requiring up-to-date branches would make every update a new commit, which cancels earlier approvals.
5. **Invite your teammates** as collaborators with write access (Settings, Collaborators).

From the next PR on, the `ownership` check works for real. None of this has been tried on GitHub yet. If a name in step 4 does not appear in the list, open one more PR so the check runs once, then try again.

## Releasing (P1)

1. Set `version` in `apps/desktop/package.json` (for example `0.1.0`) and merge it.
2. Tag the commit with the same number and push the tag: `git tag v0.1.0 && git push origin v0.1.0`. The tag must be `v` plus the app version, or the release stops at once.
3. `.github/workflows/release.yml` runs the same checks as CI, then builds installers on Windows, macOS and Linux into a **draft** release.
4. When all installers are there, open the draft on GitHub, read it, and **publish it by hand**. The auto-updater only sees published releases.
5. Installed apps look for a published release at the start and every six hours (`src/main/updater.ts`). They download it in the background and ask once: **Restart now** or **Later**. Later installs it when the app quits. Failures (offline, an unsigned Mac app) are only logged. To test it, install the previous release, publish the new one, and start the old app: it must ask within a minute.

## Known limits (read before you promise anything)

- **Unsigned installers show warnings.** Windows SmartScreen and macOS Gatekeeper both complain. Signing is planned for M4 (see [p1-platform.md](../plan/p1-platform.md)).
- **macOS is built only for the chip of the GitHub runner** (`macos-latest`, Apple silicon). Intel Macs are not covered yet. The first dmg has not been tested on a real Mac.
- **Auto-update on macOS needs a signed app.** It will not work until signing exists.
- **Untested so far:** the GitHub workflows (CI, ownership, release) have never run on GitHub; Windows and macOS have not been tried; the Linux `.deb` installer has not been built or run; real keyrings (macOS Keychain, Windows, GNOME Keyring, KWallet) and real model providers have not been tried. Everything has been run on Linux with fakes.
- **API keys are hidden only in errors.** The app removes keys from error messages. Source keys are also removed from what jobs and queries save or show through their context. It does not rewrite successful model answers, so a hostile server that echoes your key in a good answer would have it stored. Do not point the app at servers you do not trust.
- **No image decoding with `sharp` on Linux.** It crashes the whole Electron process (electron#46323). Text embeddings are fine. Do not use image models from `@huggingface/transformers` (they decode with `sharp`); show images with PDF.js in the page instead.
- **Unit tests run as plain Node; the app's worker does not.** `pnpm test` runs Electron as Node, but jobs and queries run in Electron's utility process, where `process.type` is `'utility'`. A library that checks it can act differently in the app: PDF.js thought it ran in a browser, and no paper could be processed (see [m2-checkpoint.md](../plan/m2-checkpoint.md)). Try new libraries in the app too: `apps/desktop/e2e/integration.spec.ts` runs the literature jobs there.
- **Queries and jobs share one thread.** Heavy computing in one of them holds up all the others. Local models must run in `localModelThread` (see [writing-jobs](writing-jobs.md#running-local-models-embeddings-rerankers)); the literature area's embedder and reranker do not yet.
- **Jobs run at the same time** (3 by default, 1 to 8 in Settings), but in one thread. See [writing-jobs](writing-jobs.md#jobs-run-at-the-same-time).

## Conflict drill log

- 2026-12-02: three branches (one per area, each with a table, a generated migration, a job with a test, and a screen with a nav entry, only in its own package) merged with no conflicts. The branches were small and alike, so this is a sign and not a proof. A new project got all three tables, all three nav entries showed and all three jobs ran. A project made before the merge migrated and kept its data. One finding: the shared e2e found nav links by their text, so a label that contained another label broke it. That is fixed: it finds links by their address, so labels can be anything. The lockfile recipe above worked. A same-file contract conflict does happen (see **Tests** under [Changing a contract](#changing-a-contract)).
- 2026-12-02, second drill (harder): three branches, P1 experiments, P2 literature and P3 writing. Each one deleted its demo and its demo table, added a table with migrations, a query, a screen that reads its own table through `feature:call`, and a job that starts a second job with `ctx.enqueue`. P2's branch also added a schema to contracts. **They merged with no conflicts.** On the merged code, the frozen install, lint, types, all 575 tests and the build passed. In the app, each screen showed its own row, ranked by the second job. A project made before the merge opened with the new tables, and its finished job was still listed.
  - **One e2e test failed once** on the merged code ("the page is locked down", with the message "Execution context was destroyed"). It could not be made to fail again: 33 more runs on the merged code and 33 on the code before the merge all passed. The cause is not known. It is on P1's list.
  - **Replacing a table in one step stops the migration tool with a question** ("created or renamed?"). Do it in two steps: see [Database migrations](#database-migrations).
  - The branches were alike and touched only their own folders and contracts. All of it ran on one Linux computer.
