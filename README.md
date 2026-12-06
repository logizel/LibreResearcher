# LibreResearcher

LibreResearcher is an open-source desktop app that will help a researcher go from a topic to a submission-ready paper. Eight AI agents plan the search, read papers, find gaps, run experiments, draft the text and review it. Every project is one folder on your computer. Papers are processed on your machine, every claim in the paper links to the passage that supports it, and a set of checks makes sure nothing is made up. You bring your own API keys.

**Status: early development.** The app opens, runs background jobs, stores keys and asks for approvals. The research features themselves are being built. See [docs/architecture.md](docs/architecture.md) for the full design and what exists so far.

## Quickstart

You need Node.js 24 or newer, pnpm, and a C++ compiler. The first install compiles a database library for Electron. The first `pnpm test` or `pnpm dev` then downloads Electron's program file, and can look stuck for a few minutes. Full instructions for Windows, macOS and Linux: [docs/team/setup.md](docs/team/setup.md).

```bash
pnpm install     # install everything
pnpm dev         # open the app
pnpm dev:fake    # open the app with fake AI models and fake data: no API keys needed
```

Check your setup with `pnpm lint && pnpm typecheck && pnpm test`.

## Documentation

| Read | To learn |
|---|---|
| [docs/architecture.md](docs/architecture.md) | What the app does and how it is built (a text copy of [the requirements PDF](docs/LibreResearcher.pdf)) |
| [docs/team/setup.md](docs/team/setup.md) | Installing and the commands |
| [docs/team/ownership.md](docs/team/ownership.md) | Who owns which folder |
| [docs/team/workflow.md](docs/team/workflow.md) | Branches, pull requests, approvals, migrations, releases |
| [docs/team/contracts.md](docs/team/contracts.md) | The shared data shapes and ports |
| [docs/team/writing-jobs.md](docs/team/writing-jobs.md) | How to write a background job |
| [docs/team/queries-and-screens.md](docs/team/queries-and-screens.md) | How a screen reads data, and how to use files, PDFs and source keys |
| [docs/plan/roadmap.md](docs/plan/roadmap.md) | Milestones, and the plan for each person |
| [CLAUDE.md](CLAUDE.md) | Rules for AI assistants working in this repo |

## Limits to know about

- Installers are unsigned, so Windows and macOS show a warning.
- API keys are removed from error messages only. Source keys (CORE, Semantic Scholar, Zotero) are also removed from what background work saves or shows. A server that sends a key back inside a successful answer is not caught.
- Most of the platform has been tested on Linux only. Windows, macOS and the GitHub workflows are untested so far. See [docs/team/workflow.md](docs/team/workflow.md#known-limits-read-before-you-promise-anything).

## License

GNU General Public License v3. See [LICENSE](LICENSE).
