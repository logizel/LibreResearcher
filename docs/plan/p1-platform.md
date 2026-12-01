# P1 — Platform + Experiments

You build the app everyone's work lives inside: the window, the background worker, settings and keys, releases. Later you also build the experiment sandbox.

## You own (only edit these)
`apps/desktop/`, `packages/core/`, `packages/ui/`, `packages/feature-experiments/`, `.github/`
Also shared: `packages/contracts/`. Changes there must only add things, never rename or remove, and need all 3 approvals.

## Start here
```bash
git clone <repo> && cd LibreResearcher
pnpm install
pnpm dev                                    # the app with everyone's real code
LR_FAKE_PORTS=1 LR_FAKE_MODELS=1 pnpm dev   # works with no API keys and no teammates' code
pnpm lint && pnpm typecheck && pnpm test    # must pass before every PR
```
Read `CLAUDE.md`, `docs/team/workflow.md`, and `docs/plan/roadmap.md`.

## What you give others
| Thing | Used by | When |
|---|---|---|
| Job runner, approvals, audit log, model registry, key vault (`@libre/core`) | P2, P3 | Already there (setup) |
| Shared UI kit (`@libre/ui`) | P2, P3 | Already there. Add components when asked. |
| `ensurePython(): Promise<{ python: string }>`, `runPython(args, opts): Promise<{ code, stdout, stderr }>` in core | P2 (Docling) | **M1, first task** |
| `RunsPort` (real) | P3 (numbers check, drafting) | M3 |

## What you get from others
Nothing. Your work never waits on P2 or P3.

## M1 — v0.1 release (literature review)
- [ ] **Python bootstrap.** Download `uv` into app data on first use, then use it to install a pinned Python and run scripts, with a progress bar. No admin rights. *Do this first, because P2 needs it for Docling.*
- [ ] **Model settings.**
  - Add providers (OpenAI, Anthropic, Google, any OpenAI-compatible endpoint + key).
  - Pick a model per agent.
  - Test each key with a small call when it's added.
  - The claim checker needs two models from *different* families; the screen says so.
- [ ] **Scholarly-source settings.** CORE API key (stored in the vault), Unpaywall email, optional Semantic Scholar key.
- [ ] **Privacy note on the settings screen:** "Prompts, including unpublished ideas, go to the provider you choose."
- [ ] **First-run onboarding.** Add a key → create a project (topic, venue, time window) → planner starts.
- [ ] **Parallel jobs.** Research agents (one per sub-question) run in parallel, with a concurrency limit setting.
- [ ] **Live progress.** Show which source, which paper, which experiment, per job.
- [ ] **Auto-update** from GitHub Releases. Tag `v0.1.0`.

## M2 — integration
- [ ] Run the M2 integration checkpoint (see roadmap): full app without fakes, extend the e2e test.

## M3 — Experiments (`packages/feature-experiments`)
- [ ] **Docker.** Detect it. If missing, on Windows/macOS download the official installer and launch it (one admin prompt; Windows may need a restart, then continue automatically). On Linux, show a manual-install screen with distro instructions.
- [ ] **Experiment image** from GitHub's container registry, pulled on the first run.
- [ ] **uv + Python per experiment.** Exact versions recorded on every `Run` (`pythonVersion`, `packages`).
- [ ] **Sandbox rules.**
  - No network unless allowed; time and memory limit per run.
  - The **dataset, evaluation code and metric are locked** (hashes in `ExperimentSetup`). The agent can only change the method.
- [ ] **Experiment agent.** Proposes method changes, runs them, keeps or discards each one, and logs every run. Researcher approves the setup (`approval kind: 'experiment_setup'`).
- [ ] **Real `RunsPort`.** Switch off the fake in `experimentsModule.providePorts`.
- [ ] Screen: experiment log (runs, metrics, kept/discarded).
- [ ] Known limits shown in the UI: no GPU in Docker on macOS; large experiments may need a GPU the laptop lacks.

## M4 — final release
- [ ] Signing notes: SignPath Foundation (free Windows signing for qualifying OSS); macOS needs a paid Apple account. Unsigned installers work but warn.
- [ ] Final integration checkpoint and release.

## Decisions left to you
Concurrency limits, uv/Python pin, Docker install UX per OS, experiment image contents, onboarding design.

## How to work a milestone
Ask your AI assistant: *"Use superpowers:writing-plans on the M1 section of docs/plan/p1-platform.md."* Review the plan, build it, branch `p1/<topic>`, open a PR.
