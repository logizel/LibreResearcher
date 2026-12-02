# How we work together

Read this once. [ownership.md](ownership.md) says who owns what. [setup.md](setup.md) gets your computer ready.

## The goal

Three people build in parallel. We do not want merge conflicts, waiting on each other, or breaking each other's work. Five rules make that true.

## The five rules

1. **Contracts first, and only add.** Every shared data shape and every interface between areas lives in `packages/contracts`. You may add things there. You may not rename or remove them. See [Changing a contract](#changing-a-contract).
2. **No central files to edit.** Each feature package exports one `FeatureModule` (worker side, `src/worker.ts`) and one `FeatureUI` (window side, `src/renderer.tsx`). Each bundles its own tables, migrations, jobs, tools, screens and nav entries. Two files list the modules, written once during setup: `apps/desktop/src/modules.worker.ts` and `apps/desktop/src/modules.ui.ts`. **Nobody edits them.** (There are two so the window never loads database code.)
3. **Feature packages never import each other.** To read another area's data, use a port. The ports are `PassagesPort`, `PapersPort`, `EvidencePort`, `SearchPort`, `EmbedPort` (all from literature) and `RunsPort` (from experiments). See [contracts.md](contracts.md#ports). `pnpm lint` runs `scripts/check-boundaries.mjs`. It fails if a feature package lists another `@libre/feature-*` package in its `package.json`, or imports another feature package (by name or by a relative path). CI fails too. It does **not** check which other packages you use. By convention, a feature package depends only on `@libre/contracts`, `@libre/core` and `@libre/ui`: keep to that.
4. **The database is split by owner.** Table names start with the area's prefix: `core_`, `lit_`, `idea_`, `wr_`, `exp_`. Each package has its own `src/db/schema.ts`, `drizzle.config.ts` and `drizzle/` migrations folder. No foreign keys between prefixes: refer to another area's rows by id only.
5. **Repo hygiene.** Code is formatted automatically before every commit (lefthook runs Biome), so there are no whitespace diffs. The packages the plans need are already installed, so the lockfile rarely changes. Branches are short-lived and squash-merged.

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

1. Only add. A new schema, a new optional field, a new port method, a new IPC channel. Never rename or remove: that breaks code in someone else's folder.
2. Make the change in its own PR, **titled `contracts: <what>`**. It touches only `packages/contracts` (and its tests).
3. The `ownership` check needs approval from **both other people**. Ask them in the PR.
4. Merge. **Then** each consumer updates their own code in a follow-up PR in their own package. Nobody edits another person's package to adapt it.
5. If you add a port method, add it to the fake in `packages/contracts/src/testing/fakePorts.ts` in the same PR, so everyone's tests keep working.
6. Two contract PRs that add to the **end of the same file** (a schema, or a test in `test/schemas.test.ts`) conflict. This happens even for unrelated schemas. It is easy to fix: keep both blocks. To make it rarer, put the test for a new schema in its own file, `test/<schema>.test.ts`, instead of `schemas.test.ts`. Merge contract PRs one at a time, and rebase the second one after the first merges.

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

This is the rebase case (the one in the everyday flow). If it conflicts in a `git merge` instead, run the first three commands, then finish with `git commit` instead of `git rebase --continue`. Both were tried in the 2026-12-02 drill and both gave a lockfile that passes `pnpm install --frozen-lockfile`. The lockfile only conflicts when two new packages sort next to each other; otherwise git merges it alone.

## Working without API keys or a teammate's code

```bash
pnpm dev:fake
```

This runs `pnpm dev` with two switches set (through `cross-env`, so it works on Windows too):

- **`LR_FAKE_MODELS=1`**: every agent gets an offline fake model. No key is read or needed. It answers `fake response` to everything. (The Settings screen and key storage still work.)
- **`LR_FAKE_PORTS=1`**: a port that **no module provides** gets fake data from `@libre/contracts/testing` instead of failing with `PortUnavailableError`.

What the second switch does **not** do: it does not replace a port a module does provide. Today every port is provided by a stub that returns fake data (literature provides five, experiments provides `runs`), so the switch changes nothing yet. Once P2 or P1 replaces a stub with a real port, that real port is used even with `LR_FAKE_PORTS=1`. For fixture data in your own tests, call `createFakePorts()` in the test.

Both switches are ignored by an installed (packaged) app. They are for development only.

To start the app without them, use `pnpm dev`.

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

## Known limits (read before you promise anything)

- **Unsigned installers show warnings.** Windows SmartScreen and macOS Gatekeeper both complain. Signing is planned for M4 (see [p1-platform.md](../plan/p1-platform.md)).
- **macOS is built only for the chip of the GitHub runner** (`macos-latest`, Apple silicon). Intel Macs are not covered yet. The first dmg has not been tested on a real Mac.
- **Auto-update on macOS needs a signed app.** It will not work until signing exists.
- **Untested so far:** the GitHub workflows (CI, ownership, release) have never run on GitHub; Windows and macOS have not been tried; the Linux `.deb` installer has not been built or run; real keyrings (macOS Keychain, Windows, GNOME Keyring, KWallet) and real model providers have not been tried. Everything has been run on Linux with fakes.
- **API keys are hidden only in errors.** The app removes keys from error messages. It does not rewrite successful model answers, so a hostile server that echoes your key in a good answer would have it stored. Do not point the app at servers you do not trust.
- **Jobs run one at a time** for now. Parallel jobs are on P1's M1 list.

## Conflict drill log

- 2026-12-02: three branches (one per area, each with a table, a generated migration, a job with a test, and a screen with a nav entry, only in its own package) merged with no conflicts. A new project got all three tables, all three nav entries showed and all three jobs ran. A project made before the merge migrated and kept its data. One finding: the shared e2e (`apps/desktop/e2e/smoke.spec.ts`) finds nav links by text without `exact`, so a second nav label that contains another label (`Literature Drill` next to `Literature`) breaks it. Keep nav labels from containing each other until that is fixed. The lockfile recipe above worked. A same-file contract conflict does happen (rule 6 above).
