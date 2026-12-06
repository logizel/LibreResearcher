# Roadmap (all three people read this)

| Person | Plan file | Owns |
|---|---|---|
| P1 | [p1-platform.md](p1-platform.md) | `apps/desktop`, `packages/core`, `packages/ui`, `packages/feature-experiments`, `.github` |
| P2 | [p2-literature.md](p2-literature.md) | `packages/feature-literature` |
| P3 | [p3-ideas-writing.md](p3-ideas-writing.md) | `packages/feature-ideas`, `packages/feature-writing` |
| All three | — | `packages/contracts` (a change needs the approval of both other people) |

The shared setup ([00-setup.md](00-setup.md)) is built before anyone starts. Nobody builds it by hand. Read [setup](../team/setup.md) to get your computer ready, [ownership](../team/ownership.md) and [workflow](../team/workflow.md) for the rules, and [architecture](../architecture.md) for what we are building.

## Milestones

| | Goal | P1 | P2 | P3 |
|---|---|---|---|---|
| **M0** | Setup done: app opens, demo jobs run, CI green | — (built for you) | — | — |
| **M1** | **v0.1 public release: literature review** (topic → plan → search → papers processed → screening → evidence table) | Settings, onboarding, parallel jobs, Python bootstrap, auto-update, release | The whole literature flow | Editor + claim/quote/number checks against fake data |
| **M2** | Real data flows between areas | Integration checkpoint, e2e extended | Real passages/papers/evidence/search/embed ports | Writing switched to real passages, claim → PDF link |
| **M3** | Ideas and experiments | Experiments: Docker, uv, sandbox, experiment agent, real runs port | Support novelty re-search, fixes | Gap finder + idea debate |
| **M4** | Full paper: draft → check → review → export | Signing notes, final release | Fixes from integration | Drafting, reviewers, final checks, export, Zotero |

## Integration checkpoints (end of every milestone)
1. Everyone merges their open work into `main`.
2. P1 runs the full app with **no fakes** (`pnpm dev`, not `pnpm dev:fake`) and extends the e2e tests in `apps/desktop/e2e/` with the milestone's flow: one that runs in CI without a key, and `real.spec.ts`, which runs only with a real key, since `dev:fake` hides provider problems. M2's results: [m2-checkpoint.md](m2-checkpoint.md).
3. P1 tags a release (`v0.1.0`, `v0.2.0` …), and GitHub builds the installers.

## Who waits on whom (and how not to)
| You need | From | Becomes real at | Until then use |
|---|---|---|---|
| `ensurePython()` / `runPython()` (Docling) | P1 | M1 (early: P1 does this first) | System Python + `pip install docling` on your machine |
| `PassagesPort`, `PapersPort`, `EvidencePort` | P2 | M2 | The stubs already provide fakes (`pnpm dev`). In tests: `createFakePorts()` |
| `SearchPort`, `EmbedPort` | P2 | M2 | fakes |
| `IdeasPort` | P3 | M3 | fakes |
| `RunsPort` | P1 | M3 | fakes |
| Jobs of another area (`literature.research`, `experiments.experiment`, `writing.draft`, `literature.plan`) | their owner | M1 to M4 | `ctx.enqueue(key, sharedJob(...))` works now. The new job fails with "not available yet" until its owner builds it |

Nobody blocks anybody. Every port has a fake from day one. With `pnpm dev:fake`, **every** port is a fake, also one that is already real. With `pnpm dev`, the real ports are used. Your own tests should call `createFakePorts()`.
