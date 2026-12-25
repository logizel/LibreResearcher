# LibreResearcher

LibreResearcher is an open-source desktop app that will help a researcher go from a topic to a submission-ready paper. Eight AI agents plan the search, read papers, find gaps, run experiments, draft the text and review it. Every project is one folder on your computer. Papers are processed on your machine, every claim in the paper links to the passage that supports it, and a set of checks makes sure nothing is made up. You bring your own API keys.

**Status: early development.** Every step from the topic to the exported paper is built and runs. The results still need a careful researcher: read what was included, what each claim cites and what each experiment measures before you rely on it. See [docs/architecture.md](docs/architecture.md) for the full design and what exists so far.

## Quickstart

You need Node.js 24 or newer, pnpm, and a C++ compiler. The first install compiles a database library for Electron. The first `pnpm test` or `pnpm dev` then downloads Electron's program file, and can look stuck for a few minutes. The compiler also needs Python 3. On Windows, install Visual Studio Build Tools with "Desktop development with C++"; on macOS, run `xcode-select --install`; on Debian or Ubuntu, `sudo apt install build-essential python3`.

```bash
pnpm install     # install everything
pnpm dev         # open the app
```

Check your setup with `pnpm lint && pnpm typecheck && pnpm test`.

## Documentation

| Read | To learn |
|---|---|
| [docs/architecture.md](docs/architecture.md) | What the app does and how it is built (a text copy of [the requirements PDF](docs/LibreResearcher.pdf)) |
| [docs/experiments.md](docs/experiments.md) | The experiment folder format, how a better score is judged, proofs in Lean, the sandbox and the images |
| [CLAUDE.md](CLAUDE.md) | Rules for working in this repo: areas, jobs, queries, contracts, migrations |

## Limits to know about

- Installers are unsigned, so Windows and macOS show a warning.
- API keys are removed from error messages only. Source keys (CORE, Semantic Scholar, Zotero) are also removed from what background work saves or shows. A server that sends a key back inside a successful answer is not caught.
- Most of the app has been tried on Linux only. The automated tests also run on Windows and macOS.
- The checks use AI models, so they can miss things. A claim can be marked supported and still be wrong.
- Most evidence comes from abstracts when a paper has no free PDF. The Evidence screen and the methodology section say how much.
- CORE is searched only when you add its free key. DBLP often answers automated searches with a bot check; the app then reports that it failed.
- Experiments run in Docker without a GPU, so many gaps cannot be tested. The agent should then say so and set nothing up.
- When a gap is a question, the experiment compares conditions with the same tuning for each. The app cannot tell whether the comparison is a good one, such as whether the two sides differ in only one thing: check that before you approve it.
- The novelty check says what a few searches found. It cannot say that an idea is new.
- A better score counts only when it is larger than the swing between seeds. That measures luck in the method, not luck in a small dataset.
- The app can prove theorems in Lean, and Lean's kernel, not a model, checks every proof. It cannot tell whether the Lean statement says what you mean: read it before you approve it. The first proof needs about 15 GB of disk, and each check up to 4 GB of free memory.
- It will not solve famous open problems. A strict check stops wrong proofs; it does not find right ones.
- For NeurIPS, ACL and similar venues, the LaTeX export uses the plain `article` class. Move the text into the venue's own style files before you submit.

## License

GNU General Public License v3. See [LICENSE](LICENSE).
