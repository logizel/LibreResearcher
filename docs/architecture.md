# LibreResearcher architecture

This is a text copy of the project's requirements document, [`LibreResearcher.pdf`](LibreResearcher.pdf) (14 pages, with a diagram on page 1). The wording follows the PDF. The diagram is only in the PDF.

Two kinds of notes are added:

- **Built by** lines say which package owns each section. See [team/ownership.md](team/ownership.md).
- **As built** notes say where the code today differs from the PDF, or how far it has got. The PDF text is left as it was.

**How far has the project got?** Only the walking skeleton exists. The window opens, the background worker runs, each feature package has a demo job (enqueue, progress, approval, audit entry), and CI and release workflows are in place. The agents, checks, tools and everything else in the PDF are still to be built. The plan for each person is in [plan/](plan/roadmap.md).

---

## Overview (page 1: "Fig 3: Desktop architecture with tools")

The big dashed box is the researcher's computer, and everything inside it runs locally. Only three things sit outside: the model providers, the scholarly sources, and GitHub. The orange download badges mark parts the app installs by itself the first time they're needed.

### What's inside the researcher's computer

**Desktop app (green, top).** What the researcher installs and uses.

- **Electron** is the app shell and also handles auto-updates.
- **React with Vite** builds the screens, **TipTap** is the manuscript editor, and **PDF.js** shows papers with the supporting passage highlighted.
- **Drizzle** reads and writes the database, and **Zod** defines the shape of every piece of data.
- The **Vercel AI SDK** makes every model call.
- The **key vault** stores the researcher's API keys encrypted in the operating system's keychain, never in project files.

**Export (green).** Pandoc turns the manuscript into Word, LaTeX or PDF, with BibTeX or CSL reference files, and the Zotero API syncs references to the researcher's Zotero library.

**Background worker (blue).** A separate process inside the app that runs the long jobs, so the interface never freezes. Jobs wait in a queue stored in SQLite. Approvals pause a job until the researcher says yes. Step and time limits stop agents from running forever. Progress streams live to the screen.

**Experiments (orange).** Set up on the first experiment.

- When the researcher first presses "Run experiment," the app installs Docker, which asks for one admin approval, and uses uv to set up Python and the experiment's packages.
- Runs happen in a sandbox with no network access and a time limit.
- The experiment image comes from GitHub's free container registry.

**Agents (blue, center).** The eight agents, numbered in the order they run: planner, research agents, screening, gap finder, idea debate, experiment, drafting and mock reviewers.

**Checks (blue).**

- Claim checker: two different API models must both agree that a passage supports a claim.
- Quote match: quotes must match their source exactly.
- Numbers match: every number must trace to an experiment run.
- DOI check: Crossref confirms every reference exists.
- Similarity: catches wording too close to the collected papers.
- Venue rules: checks the template and page limits.

**Built-in tools (blue).** Plain functions the agents call, with no MCP: paper search across all eight sources, citation chase (references and citing papers), library search within the project, and verify a claim.

**On-device processing (blue).** Work done on the laptop, without sending anything out.

- Docling splits PDFs into passages and tables. It installs automatically the first time a PDF is processed.
- A PDF.js fallback handles PDFs Docling can't.
- A hidden-text check catches text planted to manipulate the AI.
- transformers.js runs the embedding and reranking models locally, so search inside the project needs no API key.
- The screening ranker is written in TypeScript and learns from the researcher's include/exclude choices.

**Local storage (yellow).** One SQLite file per project, with sqlite-vec for passage vectors, a project folder for PDFs and experiment files, and an audit log recording every step. A whole project is a file and a folder the researcher can back up or copy.

### What's outside

- **Model providers (purple).** Each researcher adds their own API keys, for any provider the Vercel AI SDK supports or any OpenAI-compatible endpoint, and picks a model per agent. This is the only place prompts leave the computer.
- **Scholarly sources (yellow).** All eight: OpenAlex, Semantic Scholar, arXiv, Crossref, PubMed, Unpaywall, CORE and DBLP. Only search queries go out; papers come back.
- **GitHub (gray).** Where the open-source project lives. GitHub Actions builds the Windows, macOS and Linux installers, GitHub Releases hosts them and serves auto-updates, and the container registry hosts the experiment image. All free for public repositories.

### The flow

1. **Install and set up.** The researcher downloads the installer from GitHub Releases, opens the app and adds their API keys.
2. **Start a project.** They type their topic, target venue and time window. The background worker starts the planner, which drafts sub-questions and search queries. The job pauses until the researcher approves them.
3. **Search.** The research agents use paper search and citation chase to query all eight sources.
4. **Process the papers.** Each paper's open-access PDF goes to on-device processing. Docling installs itself the first time, the hidden-text check runs, passages are embedded locally, and everything is saved to SQLite. From here on, agents can only cite passages stored there.
5. **Screen and extract.** The researcher includes or excludes papers while the screening ranker learns from those choices. The screening agent fills the evidence table, and the researcher confirms it.
6. **Choose a gap.** The gap finder proposes gaps using several model families, the idea debate stress-tests them, and the researcher picks one.
7. **Run experiments.** On the first run, the app sets up Docker and Python automatically. The experiment agent changes only the method, runs it in the sandbox, keeps or discards each change, and logs every run.
8. **Draft.** The drafting agent writes section by section, with every claim tied to a passage and every number tied to a run.
9. **Check.** Every claim goes through the checks. Failures are highlighted in the editor for the researcher to fix.
10. **Review.** The mock reviewers critique the draft against the venue's criteria and send weak spots back to earlier steps.
11. **Final checks and export.** Similarity, venue rules, DOI checks and the AI-use statement run, then Pandoc exports the paper.

---

## 1. Desktop app (Electron)

*Built by: P1 for the shell and screens (`apps/desktop`, `packages/ui`). P3 for the manuscript editor (`packages/feature-writing`). P2 for the PDF viewer (`packages/feature-literature`).*

This is the only thing the researcher installs and the only part they interact with.

| Box | What it is | What it does in this project |
|---|---|---|
| Electron | A framework for building desktop apps with web technology | Packages the app for Windows, macOS and Linux, runs the window plus a hidden background process, and installs updates from GitHub Releases |
| React + Vite | React builds the interface; Vite bundles it | Every screen: chat, paper list, evidence table, approval prompts, experiment log, settings |
| TipTap | An open-source rich-text editor | The manuscript editor. Claims are locked blocks tied to their passages, AI text stays highlighted until accepted, and each section keeps its version history |
| PDF.js | Mozilla's PDF viewer | Opens papers inside the app. Clicking a claim jumps to the exact page and highlights the supporting passage |
| Drizzle ORM | A TypeScript database library | Reads and writes the SQLite project file with type checking, and updates the database structure when the app updates |
| Zod | A TypeScript library for describing data shapes | Defines every object (a paper, a claim, an agent's output). The same definitions check API responses, model outputs and database rows |
| Vercel AI SDK | A TypeScript library for calling AI models | One interface for every provider, structured output checked against Zod, the agent tool-calling loop, and streaming text to the screen. It doesn't require Vercel hosting |
| Key vault | Electron's safeStorage, backed by the OS keychain | Stores API keys encrypted by the operating system, never in project files, so a project can be shared safely |

**As built.**

- Electron: the shell, window, hidden worker and typed IPC exist. Auto-update (`electron-updater`) is wired and runs only in a packaged app. It has never been tried against a real release. Installers are unsigned.
- React + Vite: the shell has Projects, Jobs, Approvals and Settings screens, plus the nav entries of the four feature packages. The experiment log is built (Experiments screen). Chat, paper list and evidence table are not built here.
- TipTap and PDF.js are installed in `feature-writing` and `feature-literature`. Neither is used yet.
- Drizzle: each package has its own schema, config and migrations. See [team/workflow.md](team/workflow.md).
- The window gets its page from `app://libre/`, so it cannot read files of the computer. A screen gets project files only as bytes, through a query.
- Zod and every shared type live in `packages/contracts`. See [team/contracts.md](team/contracts.md).
- Vercel AI SDK: `ai` is version 7. Use `generateText` with `Output.object` for structured output, because `generateObject` is deprecated in this version.
- Key vault: keys are stored in the app's own data folder through Electron `safeStorage`. On Linux without a keyring, safeStorage falls back to storing keys without real encryption (`basic_text`). The app then warns and asks before storing a key. API keys are hidden only in error messages. Source keys (CORE, Semantic Scholar, Zotero) are in the same vault, and are also removed from what jobs and queries save or show through their context. A server that echoes a key inside a successful answer would not be caught.

## 2. Export

*Built by: P3 (`packages/feature-writing`).*

Export turns the finished, checked manuscript into the files a venue accepts. It runs only after the submission checks pass and the researcher signs off.

| Box | What it is | What it does in this project |
|---|---|---|
| Pandoc | A free document converter | Produces Word, LaTeX or PDF using the venue's template, and formats citations in the venue's style (IEEE, APA) through its citeproc feature |
| BibTeX / CSL | Standard reference file formats | The reference list is written from stored paper records, never from model text |
| Zotero API | Zotero's free web API | Syncs the project's references into the researcher's Zotero library, and imports papers they already have there |

**As built.** Nothing yet. The `submission` approval kind exists in contracts.

## 3. Model providers (your API keys)

*Built by: P1 (`packages/core` model registry, `apps/desktop` settings screen).*

This is the only place prompts leave the computer. The researcher brings their own keys.

| Box | What it is | What it does in this project |
|---|---|---|
| AI SDK providers | Any provider the Vercel AI SDK supports | The researcher adds a key and picks a model per agent, for example two different model families for the claim checker. Each key is tested with a small call when it's added |
| OpenAI-compatible | Any service that follows the OpenAI API format | Covers most free and open-model APIs. The researcher enters the endpoint address and the key |

The settings screen says plainly that prompts, including unpublished ideas, go to the provider the researcher chooses.

**As built.**

- Provider kinds are `openai`, `anthropic`, `google` and `openai-compatible`.
- The Settings screen has a "Test" button for each key. It runs when the researcher presses it, not automatically when the key is added. The test needs a model name.
- Settings carry the privacy note and the "two families for the claim checker" note.
- `LR_FAKE_MODELS=1` gives every agent an offline fake model that needs no key (development builds only).

## 4. Background worker

*Built by: P1 (`packages/core`, `apps/desktop/src/worker`).*

The background worker runs every long job outside the visible window, so the app never freezes. It's an Electron background process, not a server.

| Box | What it does |
|---|---|
| Job queue | Each research step is a job saved in SQLite with a status. If the app closes or crashes, the job resumes from its last checkpoint |
| Approvals | At key steps (plan, screened papers, chosen gap, experiment setup, submission) the job pauses until the researcher approves, edits or rejects |
| Retries + limits | Retries failed calls with growing waits, and caps the steps and time per job so no agent loops forever or burns through API quota |
| Live progress | Streams what each agent is doing to the screen: which source, which paper, which experiment |

Before every model call, the worker also assembles the agent's context from the database: the research brief, that agent's inputs, and the relevant passages.

**As built.**

- The queue, approvals, retries, limits and progress all exist and are tested. The worker is an Electron `utilityProcess`.
- Up to 3 jobs run at the same time, in one thread. The researcher sets 1 to 8 in Settings (`jobConcurrency`). Rules for handlers: [team/writing-jobs.md](team/writing-jobs.md#jobs-run-at-the-same-time).
- Retries: 3 attempts, waiting 0.5 s, then 1 s. Default limits: 200 steps per job (counted across retries and replays) and 30 minutes per run.
- A handler is run again from the start after each approval. Rules for writing handlers: [team/writing-jobs.md](team/writing-jobs.md).
- Context assembly is `assembleContext` in `@libre/core`.

## 5. Experiments (set up on first run)

*Built by: P1 (`packages/feature-experiments`).*

This is where the experiment agent's code actually runs. Nothing is installed until the researcher first presses Run experiment.

| Box | What it does |
|---|---|
| Docker | Runs every experiment in an isolated container, cut off from the researcher's files. If Docker is missing, the app downloads the official installer and launches it. The researcher approves one admin prompt (Windows may also need a restart), and the app continues automatically |
| uv + Python | Installs the exact Python version and packages each experiment needs, without admin rights, and records the versions so results can be reproduced |
| Sandbox rules | No network access unless allowed, plus time and memory limits per run. The dataset, evaluation code and metric are locked, so the agent can only change the method, never how results are measured |

Two limits: Docker can't use the GPU on macOS, and large experiments may need a GPU the laptop doesn't have.

**As built.** See [experiments.md](experiments.md) for the folder format and the details.

- Docker: detected on the Experiments screen (missing, stopped, no permission, ready). On macOS and Windows a job downloads Docker Desktop, checks it is signed by Docker Inc and installs it after the researcher accepts Docker's terms. Windows installs for the account only, so no admin prompt. This has only been tested with fakes on Linux, not on a real Mac or Windows computer. On Linux the screen shows install steps per distribution.
- uv + Python: uv in the experiment image installs the exact Python and the pinned packages into a Docker volume per package set. The versions are recorded on every run.
- Sandbox rules: as described in experiments.md (no network unless allowed, memory, CPU, process and time limits, read-only system, no capabilities). `eval.py` runs in a second container that never sees the method. The data, `eval.py` and the metric are hashed at approval and checked before every run.
- Tried with real Docker on Linux: `test/docker.real.test.ts` runs a whole experiment through the job runner.

## 6. Agents

*Built by: P2 for agents 1, 2 and 3. P3 for agents 4, 5, 7 and 8. P1 for agent 6.*

The agents do the work that needs judgment. Each one is a prompt plus a Zod output shape, not a separate program. They never talk to each other directly: each reads its inputs from the database and writes structured results back.

| # | Agent | Reads | Writes | Researcher approves? |
|---|---|---|---|---|
| 1 | Planner | Topic, venue, time window | Research brief, sub-questions, queries with synonyms | Yes |
| 2 | Research agents | One sub-question each, running in parallel | Papers found, citation links, search log | No |
| 3 | Screening | Ranked papers | Include/exclude suggestions with reasons, then the evidence table (method, dataset, metric, result), each cell linked to its passage | Yes |
| 4 | Gap finder | Confirmed evidence table | Gaps: empty cells, contradicting results, future work nobody did. Several model families propose gaps, then review each other anonymously | No |
| 5 | Idea debate | Strongest gaps | Arguments from an advocate, a skeptic and a novelty checker (who searches again for prior work), as an argument map rather than a score | Yes, picks the gap |
| 6 | Experiment | Chosen gap, locked data and metric | Method changes run in the sandbox; every run kept or discarded and logged | Yes, the setup |
| 7 | Drafting | Gap, evidence table, runs, venue structure | Sections where every claim carries a passage ID and every number a run ID | Through the editor |
| 8 | Mock reviewers | Draft, venue review criteria | Reviews from several reviewer agents plus an area chair; weak points sent back to agents 2, 6 or 7 | Yes, which to act on |

**As built.** The experiment agent (6) is built in `feature-experiments` (see section 5). Of the others, see each owner's package. Contracts has an input and output schema for each one (`agents.ts`), and an agent id for each. There is a ninth id, `claimChecker`, because the claim checker needs its own model assignment. The approval kinds are `plan`, `screened_papers`, `chosen_gap`, `experiment_setup`, `submission` and `generic`.

## 7. Checks

*Built by: P3 (`packages/feature-writing`), except where the section says otherwise.*

The checks are the quality gate between the agents and the manuscript. Anything that fails is highlighted in the editor for the researcher to fix or delete.

Run on every claim, and again after every edit:

- **Claim checker.** Every cited ID must exist. Then two API models from different families each judge whether the passage supports the claim. Both must agree; otherwise the claim is flagged "unsure."
- **Quote match.** Quoted text must match the source exactly, character for character.
- **Numbers match.** Every number must trace to a logged run or to a passage containing it. Otherwise it becomes a placeholder like `[VALUE: verify]`.

Run before export:

- **DOI check.** Every reference is looked up on Crossref to confirm it exists and the details match. Every reference must also be cited in the text.
- **Similarity.** Compares the draft with every collected paper, using exact word overlap to catch copied phrasing and embeddings to catch close paraphrase. It covers the project's papers, not the whole web the way iThenticate does, and the app says so.
- **Venue rules.** Checks the template, page and word limits, required sections, citation style, double-blind anonymization, and the AI-use statement.

**As built.** No check is built. `CheckResult` in contracts names the six checks. The claim checker needs two models of different families. Settings that give the claim checker two models of the same family are refused (`ModelAssignmentsSchema`). `feature-writing` has a helper, `loadClaimPassages`, that reads passages through the passages port.

## 8. Built-in tools (plain functions)

*Built by: P2 for paper search, citation chase and library search. P3 for verify.*

These are the agents' only way to reach data. They're ordinary TypeScript functions the agents call through the Vercel AI SDK, with no MCP and no separate server. All the safety rules live inside them.

- **Paper search.** Searches all eight sources in parallel, merges duplicates, and saves every paper with an ID before any agent can use it. It also applies rate limits and caching, and logs every query.
- **Citation chase.** Fetches what a paper cites and what cites it, through Semantic Scholar and OpenAlex. The year filter doesn't apply here, so foundational older papers are found.
- **Library search.** Searches stored passages using keyword search (SQLite FTS5) plus meaning search (sqlite-vec), then reranks. Each result carries its passage ID, so agents can only cite what they were shown.
- **Verify.** Runs the claim checker on one claim. Agents check their own work with it, and the editor runs it when the researcher edits a claim.

**As built.** A feature package returns its tools from `FeatureModule.tools`. No tool is built yet.

## 9. Scholarly sources

*Built by: P2 (`packages/feature-literature`).*

These are the eight free scholarly APIs, searched in parallel.

| Source | What it's good for |
|---|---|
| OpenAlex | Broadest coverage, citation links, open-access links |
| Semantic Scholar | Citation graph, references and citing papers |
| arXiv | Preprints, always with a free PDF |
| Crossref | Accurate DOI metadata, reference lists |
| PubMed | Biomedical papers, free full text through PubMed Central |
| Unpaywall | Finding a legal free PDF by DOI (lookup only, not search) |
| CORE | Open-access papers from university repositories |
| DBLP | Computer science venues |

How fetching works, in five stages:

1. Search every source in parallel with a year filter.
2. Merge and de-duplicate by DOI, then arXiv or PubMed ID, then title plus year plus first author.
3. Rank by relevance and chase citations.
4. Get the full text legally, trying arXiv, PubMed Central, Unpaywall, Semantic Scholar and OpenAlex links, then CORE.
5. Process the PDF on the laptop and store its passages.

**As built.** The source names are `SourceId` in contracts, and `paperDedupKey()` implements the merge rule of stage 2. No source client exists yet.

## 10. On-device processing

*Built by: P2 (`packages/feature-literature`). P1 supplies the Python bootstrap that Docling needs.*

This turns downloaded papers into citable passages on the laptop. No paper text is sent to an AI provider for this step.

| Box | What it does |
|---|---|
| Docling | Splits each PDF into passages, sections and tables, with page positions so PDF.js can highlight them. Installed automatically through uv on the first PDF, with a progress bar |
| PDF.js fallback | If Docling fails on a file, basic text extraction with positions is used instead, so no paper is lost |
| Hidden-text check | Flags text invisible to a reader (white, tiny or off-page) but readable by AI, a known trick for planting instructions. Flagged text is hidden from agents |
| Embeddings | A small model run with transformers.js turns each passage into a vector. It downloads once, runs on the CPU and needs no API key |
| Reranker | A small model run with transformers.js re-orders search results so agents see the best 8–15 passages |
| Screening ranker | A simple TypeScript model that learns from include/exclude decisions and moves likely-relevant papers to the top |

**As built.** Nothing yet. `Passage` has `page`, `bbox` and `hiddenTextFlag`, and the passages port never returns a flagged passage. `@huggingface/transformers` loads in development and in the packaged Linux app. The blocked install scripts of `onnxruntime-node` and `protobufjs` are not needed for that. PDF.js draws pages under the window's security rules.

## 11. Local storage (the shared memory)

*Built by: P1 (`packages/core`). Each package owns its own tables.*

This holds the whole project, and it's also the agents' shared memory. Models remember nothing between calls, so agents share what they know only through this database.

| Box | What it does |
|---|---|
| SQLite | One file per project: papers, passages, evidence table, gaps, runs, claims, manuscript versions, jobs, approvals. Links such as "paper cites paper" or "claim supported by passage" are tables, so no graph database is needed |
| sqlite-vec | Passage vectors in the same file. About 50,000 passages are searched in milliseconds, so no separate vector database is needed |
| Project folder | Downloaded PDFs plus every experiment's code, logs and outputs |
| Audit log | Who did what, with which model and prompt, and what the researcher approved. The methods section, search methodology and AI-use statement are generated from it |

**As built.**

- A project is a folder: `project.sqlite`, `pdfs/` and `experiments/`.
- The sqlite-vec extension is loaded when a project opens.
- Table names carry a prefix per package (`core_`, `lit_`, `idea_`, `wr_`, `exp_`), with no foreign keys between prefixes.
- The audit log is `core_audit`. Read it with `listAudit` from `@libre/core`. The job runner also audits the researcher's approvals and cancellations.

## 12. GitHub (open source)

*Built by: P1 (`.github/`, `apps/desktop/electron-builder.yml`).*

GitHub hosts the open-source project and delivers the app, and it's free for public repositories.

- **GitHub Actions** builds the Windows, macOS and Linux installers when a version is tagged, and runs the tests, including the citation-accuracy tests.
- **GitHub Releases** hosts the installers, and the app's updater checks here for new versions.
- **Container registry** hosts the experiment image the sandbox pulls on the first run.

Unsigned installers work but show a warning. SignPath Foundation offers free Windows signing to qualifying open-source projects; macOS signing needs a paid Apple account.

**As built.**

- `ci.yml` runs install, lint, typecheck, test and build on Ubuntu, Windows and macOS, and the end-to-end test on Ubuntu. No citation-accuracy tests exist yet.
- `release.yml` runs on a tag such as `v0.1.0`. It checks the tag matches the app version, runs the same checks, then builds installers on all three systems into one **draft** release. A person publishes the draft by hand.
- Installers: NSIS (Windows), dmg (macOS, built for the runner's chip only), AppImage and deb (Linux).
- None of the GitHub workflows has run on GitHub yet. See [team/workflow.md](team/workflow.md) for the limits.
- `experiment-image.yml` publishes the experiment image to the container registry (amd64 and arm64). It has not run on GitHub yet. The package must be made public once after the first publish.

---

## The full flow

1. **Install.** Download from GitHub Releases, then add model keys and scholarly-source keys in settings.
2. **Start.** Type the topic, venue and time window. The worker creates the project file.
3. **Plan.** The planner writes the brief and queries, and the researcher approves.
4. **Search.** The research agents search all sources and chase citations.
5. **Process.** PDFs are downloaded, Docling splits them into passages, the hidden-text check runs, and embeddings are stored.
6. **Screen.** The researcher includes or excludes papers, and the screening agent fills the evidence table for the researcher to confirm.
7. **Choose a gap.** The gap finder proposes gaps, the idea debate tests them, and the researcher picks one.
8. **Experiment.** Docker and uv set up on the first run, and the experiment agent runs and logs method changes.
9. **Draft.** The drafting agent writes sections with every claim and number tied to its source.
10. **Check.** Claims, quotes and numbers are verified, and failures are highlighted.
11. **Review.** The mock reviewers critique the draft, and weak points loop back to earlier agents.
12. **Final checks.** Similarity, DOI and venue rules run, and the AI-use statement is generated.
13. **Export.** Pandoc produces the final file, and references sync to Zotero.

**As built.** Steps 1 and 2 partly work: keys can be stored and a project can be created. The planner and every later step are still to be built. Where each step is built, and when, is in [plan/roadmap.md](plan/roadmap.md).
