# Roadmap

Read [setup](../team/setup.md) to get your computer ready, [workflow](../team/workflow.md) for the rules, and [architecture](../architecture.md) for what we are building.

| Area | Folders |
|---|---|
| Platform | `apps/desktop`, `packages/core`, `packages/ui`, `.github` |
| Literature | `packages/feature-literature` |
| Ideas | `packages/feature-ideas` |
| Writing | `packages/feature-writing` |
| Experiments | `packages/feature-experiments` |
| Shared | `packages/contracts` |

## Milestones

| | Goal | Platform and experiments | Literature | Ideas and writing |
|---|---|---|---|---|
| **M0** | Setup done: app opens, demo jobs run, CI green | Done | — | — |
| **M1** | **v0.1 public release: literature review** (topic → plan → search → papers processed → screening → evidence table) | Settings, onboarding, parallel jobs, Python bootstrap, auto-update, release | The whole literature flow | Editor + claim/quote/number checks against fake data |
| **M2** | Real data flows between areas | Integration checkpoint, e2e extended | Real passages/papers/evidence/search/embed ports | Writing switched to real passages, claim → PDF link |
| **M3** | Ideas and experiments | Experiments: Docker, uv, sandbox, experiment agent, real runs port | Support novelty re-search, fixes | Gap finder + idea debate |
| **M4** | Full paper: draft → check → review → export | Signing, final release | Fixes from integration | Drafting, reviewers, final checks, export, Zotero |

## Integration checkpoints (end of every milestone)

1. Merge all open work into `main`.
2. Run the full app with **no fakes** (`pnpm dev`, not `pnpm dev:fake`) and extend the e2e tests in `apps/desktop/e2e/` with the milestone's flow: one that runs in CI without a key, and `real.spec.ts`, which runs only with a real key, since `dev:fake` hides provider problems. M2's results: [m2-checkpoint.md](m2-checkpoint.md).
3. Tag a release (`v0.1.0`, `v0.2.0` …), and GitHub builds the installers.

## Working on one area before another is ready

Every port has a fake, so no area waits on another. With `pnpm dev:fake`, **every** port is a fake, also one that is already real. With `pnpm dev`, the real ports are used. Tests call `createFakePorts()`.

A job of another area (`literature.research`, `experiments.experiment`, `writing.draft`, `literature.plan`) can be started with `ctx.enqueue(key, sharedJob(...))` at any time. Until that area builds the handler, the new job fails with "not available yet".
