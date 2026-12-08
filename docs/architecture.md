# LibreResearcher architecture

This is a text copy of the project's requirements document, [`LibreResearcher.pdf`](LibreResearcher.pdf) (14 pages, with a diagram on page 1). The wording follows the PDF. The diagram is only in the PDF.

Two kinds of notes are added:

- **Code** lines say which package holds each section.
- **As built** notes say where the code today differs from the PDF, or how far it has got. The PDF text is left as it was.

**How far has the project got?** Only the walking skeleton exists. The window opens, the background worker runs, each feature package has a demo job (enqueue, progress, approval, audit entry), and CI and release workflows are in place. The agents, checks, tools and everything else in the PDF are still to be built. The milestones are in [plan/roadmap.md](plan/roadmap.md).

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

*Code: the shell and screens in `apps/desktop` and `packages/ui`, the manuscript editor in `packages/feature-writing`, the PDF viewer in `packages/feature-literature`.*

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

- Electron: the shell, window, hidden worker and typed IPC exist. Auto-update (`electron-updater`) is wired and runs only in a packaged app. It has never been tried against a real release. Installers are unsigned unless the release has signing secrets (see [team/releases.md](team/releases.md)). The packaged app switches off `RunAsNode`, `NODE_OPTIONS` and the inspector, and loads only from a checked `app.asar` (`electronFuses`).
- React + Vite: the shell has the Assistant, Projects, Jobs, Approvals and Settings screens, plus the nav entries of the four feature packages.
- The **Assistant** (`apps/desktop/src/renderer/assistant/`) is the first screen. With no project open, the first message is the topic: the assistant suggests a name, asks for a folder and starts the project with its plan. A folder that already holds other files, such as Downloads, gets a new folder inside it named after the project (`projectDirFor` in `src/shared/projectFolder.ts`). In a project, one thread shows the library chat (`literature.chat`, with sources), every top-level job as a task row with its live steps, and every approval as a card answered in place (plan and screening with one click; the others link to their screen). `/` lists commands that start jobs or open screens (`/plan`, `/screen`, `/extract`, `/gaps`, `/draft`, `/experiment`, `/review`, `/check`, `/zotero-import`, `/zotero-push`, and screens such as `/evidence`); `@` adds a paper to a question. A "Next step" card reads the areas' queries and offers the one thing to do now. Helper jobs count as work in progress, and a paper counts as having evidence only once one of its cells is confirmed, so after screening the card offers "Extract the evidence" until the researcher has confirmed cells. An evidence-only screening approval is called "the evidence table" and links to that screen. If no model is connected, the thread starts with a "Connect a model" card. The chat primitives (`PromptBar`, `AgentTask`, `AssistantMessage`, `SuggestionCard`, `Shimmer`) are in `@libre/ui`, adapted from Beautiful UI (MIT). The paper list, screening, evidence table and the library chat ("Ask the library") are in `feature-literature`; gaps and argument maps in `feature-ideas`; the editor, reviews and submission screens in `feature-writing`; the experiment log in `feature-experiments`.
- TipTap is the editor in `feature-writing`; PDF.js shows papers in `feature-literature`, opened at the cited passage.
- Drizzle: each package has its own schema, config and migrations. See [team/workflow.md](team/workflow.md).
- The window gets its page from `app://libre/`, so it cannot read files of the computer. A screen gets project files only as bytes, through a query.
- Zod and every shared type live in `packages/contracts`. See [team/contracts.md](team/contracts.md).
- Vercel AI SDK: `ai` is version 7. Use `generateText` with `Output.object` for structured output, because `generateObject` is deprecated in this version.
- Key vault: keys are stored in the app's own data folder through Electron `safeStorage`. On Linux without a keyring, safeStorage falls back to storing keys without real encryption (`basic_text`). Electron finds the keyring only on desktops it knows (GNOME, KDE…); on others, such as Hyprland or Sway, the app asks for the Secret Service itself (`src/main/keyring.ts`), so gnome-keyring or KWallet is used when running. The app then warns and asks before storing a key. API keys are hidden only in error messages. Source keys (CORE, Semantic Scholar, Zotero) are in the same vault, and are also removed from what jobs and queries save or show through their context. A server that echoes a key inside a successful answer would not be caught.

## 2. Export

*Code: `packages/feature-writing`.*

Export turns the finished, checked manuscript into the files a venue accepts. It runs only after the submission checks pass and the researcher signs off.

| Box | What it is | What it does in this project |
|---|---|---|
| Pandoc | A free document converter | Produces Word, LaTeX or PDF using the venue's template, and formats citations in the venue's style (IEEE, APA) through its citeproc feature |
| BibTeX / CSL | Standard reference file formats | The reference list is written from stored paper records, never from model text |
| Zotero API | Zotero's free web API | Syncs the project's references into the researcher's Zotero library, and imports papers they already have there |

**As built.** `writing.export` in `feature-writing`.

- It runs only when the newest final checks passed and still match the manuscript (any saved edit makes them stale), and then only after the `submission` approval, where the researcher confirms they read the manuscript and take responsibility for it.
- Pandoc 3.14 and, for PDF, Typst 0.15.1 are downloaded on the first export into the app's data folder, pinned by version, size and SHA-256 (`src/export/tools.ts`). PDF goes through Typst, so no LaTeX install is needed. Word uses citeproc with the venue's CSL style (six styles, pinned to one commit of the CSL repository). LaTeX uses the venue's document class with natbib and a `.bib` file.
- References are made only from paper records (`src/export/bibtex.ts`), for the papers that the claims' passages belong to. A double-blind paper gets "Anonymous authors".
- Files go to `exports/<date>-<format>/` in the project folder, with the Markdown source, `.bib`, CSL JSON and the style next to the output. The Submission screen saves them where the researcher wants.
- Zotero (`writing.zotero`): push adds the cited (or all included) papers to the researcher's library, skipping those already there by DOI or title, in batches of 50 with a write token so a restart never adds twice; pull imports the library's items through `literature.importPapers`, which processes their PDFs. The key goes only into the `Zotero-API-Key` header.
- Not tried with real Pandoc output yet: the tests use a stand-in for Pandoc.

## 3. Model providers (your API keys)

*Code: the model registry in `packages/core`, the settings screen in `apps/desktop`.*

This is the only place prompts leave the computer. The researcher brings their own keys.

| Box | What it is | What it does in this project |
|---|---|---|
| AI SDK providers | Any provider the Vercel AI SDK supports | The researcher adds a key and picks a model per agent, for example two different model families for the claim checker. Each key is tested with a small call when it's added |
| OpenAI-compatible | Any service that follows the OpenAI API format | Covers most free and open-model APIs. The researcher enters the endpoint address and the key |

The settings screen says plainly that prompts, including unpublished ideas, go to the provider the researcher chooses.

**As built.**

- Provider kinds are `openai`, `anthropic`, `google` and `openai-compatible`.
- Settings show one card per provider, with its own key field and "Test" button. A key belongs to a provider, not to an agent. One click adds a preset (`apps/desktop/src/shared/providerPresets.ts`). Free ones come first and are marked: OpenRouter (its `:free` models are offered first), Groq, Google Gemini, Cerebras, Mistral, and the local servers Ollama and LM Studio. Then the paid OpenAI and Anthropic, and any OpenAI-compatible server. A local server needs no key: connecting stores a placeholder (`no-key-needed`), so it counts as set up everywhere. The first-run "Connect a model" card uses the same presets: provider, key, then a model from the provider's own list.
- A key is tested right after it is saved, when a model is known; "Test" runs it again.
- Models are picked from the provider's own list (`keys:models`, which asks the provider's `/models` endpoint with the stored key and returns only model names). Typing a name still works. One default model serves every agent; any agent can get its own, and the claim checker always picks two.
- Settings carry the privacy note and the "two families for the claim checker" note.
- `LR_FAKE_MODELS=1` gives every agent an offline fake model that needs no key (development builds only).

## 4. Background worker

*Code: `packages/core`, `apps/desktop/src/worker`.*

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

*Code: `packages/feature-experiments`.*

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

*Code: agents 1, 2 and 3 in `packages/feature-literature`; agents 4 and 5 in `packages/feature-ideas`; agents 7 and 8 in `packages/feature-writing`; agent 6 in `packages/feature-experiments`.*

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

**As built.** All eight are built: 1–3 in `feature-literature` (`literature.plan`, `literature.research`, `literature.screen`), 4 and 5 in `feature-ideas` (`ideas.findGaps`, `ideas.debate`), 6 in `feature-experiments` (see section 5), 7 and 8 in `feature-writing` (`writing.draft`, `writing.review`).

- Gap finder: every model assigned to `gapFinder` proposes gaps from the confirmed evidence table, citing passage ids; ids the model was not shown are dropped, and a gap with no evidence left is dropped. Then each model scores the gaps under shuffled labels (G1, G2…), so no model knows which gaps are its own. The top three go to the debate.
- Idea debate: an advocate, a skeptic (who attacks the advocate's points) and a novelty checker, who searches the sources again for prior work. The result is an argument map per gap; the researcher picks a gap through the `chosen_gap` approval or later on the Ideas screen.
- Drafting writes the venue's sections as blocks: a "claim" must cite passage or run ids, connecting "text" may not contain numbers. Unshown ids are dropped, untraced numbers become `[VALUE: verify]`, the text stays highlighted as AI text until accepted, and every claim is checked.
- Mock reviewers: at least three reviewers (by persona, or by model when more are assigned) and an area chair. The researcher picks points through a `generic` approval; each goes to `literature.research`, `experiments.experiment` or `writing.draft`.
- In fake mode the models answer plain text, so these agents fail with a clear error; their tests use scripted fakes.
- Small free models often answer in a slightly wrong shape. So the schema a model answers is loose (plain strings for ids, kinds and routes, such as `"attacks": "1"` or `"Include"`), and the job keeps only what makes sense: ids it showed, known kinds, at most so many items. A call whose answer still has the wrong shape is asked once more (`retryOnBadShape` in `@libre/core`). After that: a screening batch splits in half and a single paper that still fails stays undecided; a debater that still fails is left out of that gap's map. A failed job's error names the field that was wrong (`describeModelError`), such as `arguments: expected array, received undefined`, and never quotes the model's text.
- Screening takes the 100 most relevant undecided papers per run (`SCREEN_PER_RUN`) and says how many wait for the next run.
- Screening judges papers mostly on their abstracts, because the search does not read PDFs, so it can rarely cite a passage. Approving the screening starts `literature.extract` for the included papers that got no cell. The job takes included papers with no confirmed cell (30 per run, `EXTRACT_PER_RUN`, most relevant first), reads the PDFs nobody has tried (the same code as `literature.process`), then asks the `screening` model one paper per call for method, dataset, metric and result. It shows the paper's visible passages, tables and method or result sections first, about 5000 tokens. A cell must cite a passage id it was shown; other cells are dropped. Draft cells are saved unconfirmed and one `screened_papers` approval (key `evidence`, no decisions) confirms them, so no contract changed. A paper with no readable PDF gets no cells, and the Evidence screen says why. The Evidence screen and `/extract` start the job by hand.

Contracts has an input and output schema for each one (`agents.ts`), and an agent id for each. Contracts has an input and output schema for each one (`agents.ts`), and an agent id for each. There is a ninth id, `claimChecker`, because the claim checker needs its own model assignment. The approval kinds are `plan`, `screened_papers`, `chosen_gap`, `experiment_setup`, `submission` and `generic`.

## 7. Checks

*Code: `packages/feature-writing`, except where the section says otherwise.*

The checks are the quality gate between the agents and the manuscript. Anything that fails is highlighted in the editor for the researcher to fix or delete.

Run on every claim, and again after every edit:

- **Claim checker.** Every cited ID must exist. Then two API models from different families each judge whether the passage supports the claim. Both must agree; otherwise the claim is flagged "unsure."
- **Quote match.** Quoted text must match the source exactly, character for character.
- **Numbers match.** Every number must trace to a logged run or to a passage containing it. Otherwise it becomes a placeholder like `[VALUE: verify]`.

Run before export:

- **DOI check.** Every reference is looked up on Crossref to confirm it exists and the details match. Every reference must also be cited in the text.
- **Similarity.** Compares the draft with every collected paper, using exact word overlap to catch copied phrasing and embeddings to catch close paraphrase. It covers the project's papers, not the whole web the way iThenticate does, and the app says so.
- **Venue rules.** Checks the template, page and word limits, required sections, citation style, double-blind anonymization, and the AI-use statement.

**As built.** All six are built in `feature-writing`.

- Claim, quote and numbers checks run as `writing.verifyClaim` after every save and every draft. The claim checker needs two models of different families (`ModelAssignmentsSchema` refuses one family); with one model, a fake, or a disagreement, the claim is "unsure".
- A claim that cites only experiment runs, no passage, skips the claim checker, as there is no text for it to read. It is "supported" when it states at least one number and every number matches a metric of a cited run, such as "accuracy of 0.956140350877193" citing a run whose metrics hold that value. With no number, or with a `[VALUE: verify]` left, it stays "unsure"; a number no cited run holds makes it "failed". Numbers must match exactly, so a rounded 0.956 does not match 0.956140350877193.
- Each claim-checker model answers `{"supports": false, "rationale": "..."}`. A clear word counts too ("yes", "unsupported", or the field named `supported` or `verdict`), but a verdict with no reason does not: that model's answer is then unclear and the claim stays unsure. Each try gets 60 seconds. A rate limit waits as long as the server asks, or 15, 30, then 60 seconds (`waitOnRateLimit` in `@libre/core`), because free tiers allow only a few calls a minute and three claims are checked at once. Every model call that asks for JSON says "JSON" in its prompt (`jsonHint` in the model registry), since Groq refuses JSON mode otherwise.
- `writing.finalChecks` runs the claim check over the whole manuscript (every claim must be supported), the DOI check (Crossref `/works/<doi>`, title and year must match, year off by one allowed; a DOI unknown to Crossref is checked at doi.org; a paper without a DOI is searched by title, and an arXiv or PubMed paper without one passes with a note), similarity (shared 8-word runs outside quotation marks, and embeddings with cosine at least 0.9 plus half the words shared) and the venue rules (required sections, word limit, estimated pages, double-blind wording, the AI-use statement, leftover `[VALUE: verify]`).
- References come only from cited passages, so every reference is cited by construction.
- The citation style is applied by the export, not checked. The page count is estimated from words per page of the template; the screen says to check the exported PDF.
- `test/citation-accuracy.test.ts` is a fixed set of cases the checks must answer correctly. CI runs it as its own step.

## 8. Built-in tools (plain functions)

*Code: paper search, citation chase and library search in `packages/feature-literature`; verify in `packages/feature-writing`.*

These are the agents' only way to reach data. They're ordinary TypeScript functions the agents call through the Vercel AI SDK, with no MCP and no separate server. All the safety rules live inside them.

- **Paper search.** Searches all eight sources in parallel, merges duplicates, and saves every paper with an ID before any agent can use it. It also applies rate limits and caching, and logs every query.
- **Citation chase.** Fetches what a paper cites and what cites it, through Semantic Scholar and OpenAlex. The year filter doesn't apply here, so foundational older papers are found.
- **Library search.** Searches stored passages using keyword search (SQLite FTS5) plus meaning search (sqlite-vec), then reranks. Each result carries its passage ID, so agents can only cite what they were shown.
- **Verify.** Runs the claim checker on one claim. Agents check their own work with it, and the editor runs it when the researcher edits a claim.

**As built.** Paper search and citation chase are in `feature-literature/src/tools/`; library search is the passages port (`searchPassages`: FTS5 plus sqlite-vec, then the reranker); verify is `feature-writing/src/tools/verify.ts`. A feature package returns its tools from `FeatureModule.tools`.

## 9. Scholarly sources

*Code: `packages/feature-literature`.*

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

**As built.** All eight clients are in `feature-literature/src/sources/`, with rate limits, a ten-minute cache and up to two retries after HTTP 429 or 503 (`http.ts`; it waits as long as Retry-After asks, up to 10 seconds). A source that fails is named in the job's progress and in the `research.done` audit entry, such as "dblp sent a web page instead of search results; it may be blocking automated searches" or "core refused the request (HTTP 401). Check its key in Settings". Papers outside the approved years, and papers with no year when a range is set, are dropped, from the search and from the citation chase. The chase keeps, per paper, the 15 references and 15 citing papers that best match the sub-question. `paperDedupKey()` implements the merge rule of stage 2. Papers the researcher already has (such as their Zotero library) come in through `literature.importPapers`.

## 10. On-device processing

*Code: `packages/feature-literature`. The Python bootstrap that Docling needs is in `packages/core`.*

This turns downloaded papers into citable passages on the laptop. No paper text is sent to an AI provider for this step.

| Box | What it does |
|---|---|
| Docling | Splits each PDF into passages, sections and tables, with page positions so PDF.js can highlight them. Installed automatically through uv on the first PDF, with a progress bar |
| PDF.js fallback | If Docling fails on a file, basic text extraction with positions is used instead, so no paper is lost |
| Hidden-text check | Flags text invisible to a reader (white, tiny or off-page) but readable by AI, a known trick for planting instructions. Flagged text is hidden from agents |
| Embeddings | A small model run with transformers.js turns each passage into a vector. It downloads once, runs on the CPU and needs no API key |
| Reranker | A small model run with transformers.js re-orders search results so agents see the best 8–15 passages |
| Screening ranker | A simple TypeScript model that learns from include/exclude decisions and moves likely-relevant papers to the top |

**As built.** `literature.process` in `feature-literature`.

- "Process PDFs" takes the most relevant papers that have not been tried. A paper with no free PDF stays failed and is not tried again, so each run moves on; adding its PDF by hand processes it.
- Docling 2.15 installs once per data folder before the first paper (on Linux with the CPU-only torch, so no CUDA libraries), outside each paper's time limit. Each paper gets 5 minutes in Docling and then falls back to PDF.js. The job may run 2 hours. Why a paper failed is kept on the paper (`pdf_error`), without URLs.
- The hidden-text check reads each glyph's drawing state from PDF.js: invisible render modes, white or near-background colour, tiny size, and text off the page. A passage is hidden when its box overlaps hidden text, or when it repeats four hidden words in a row. An image page whose text is all invisible is treated as an OCR text layer, not planted text. The passages port never returns a flagged passage.
- The embedder and reranker run through transformers.js in their own worker thread (`localModelThread`), so screens stay responsive. The reranker scores 8 pairs per call.
- Not re-measured on a real library since the hidden-text fixes (see [plan/m2-checkpoint.md](plan/m2-checkpoint.md), finding 8).

## 11. Local storage (the shared memory)

*Code: `packages/core`. Each package keeps its own tables.*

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

*Code: `.github/`, `apps/desktop/electron-builder.yml`.*

GitHub hosts the open-source project and delivers the app, and it's free for public repositories.

- **GitHub Actions** builds the Windows, macOS and Linux installers when a version is tagged, and runs the tests, including the citation-accuracy tests.
- **GitHub Releases** hosts the installers, and the app's updater checks here for new versions.
- **Container registry** hosts the experiment image the sandbox pulls on the first run.

Unsigned installers work but show a warning. SignPath Foundation offers free Windows signing to qualifying open-source projects; macOS signing needs a paid Apple account.

**As built.**

- `ci.yml` runs install, lint, typecheck, test, the citation-accuracy tests (as their own step) and build on Ubuntu, Windows and macOS, and the end-to-end test on Ubuntu.
- `release.yml` runs on a tag such as `v0.1.0`. It checks the tag matches the app version, runs the same checks, then builds installers into one **draft** release. A person publishes the draft by hand.
- Installers: NSIS (Windows), two dmgs (macOS: Apple silicon and Intel, each on its own runner), AppImage and deb (Linux).
- Signing runs only when its secrets exist: Developer ID signing and notarization on macOS, SignPath on Windows (then `scripts/update-latest-yml.mjs` fixes the updater's hash). See [team/releases.md](team/releases.md).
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

**As built.** Every step has code and tests with fake models and fake ports, and the e2e tests run the areas together on real ports. Still to do before calling it finished: a full run with real keys (the last real-key run stopped at step 5 before finding 9 was fixed), trying the installers, Docker and keyrings on real Macs and Windows computers, a real export through Pandoc, and signing (which needs the certificates). See [plan/m2-checkpoint.md](plan/m2-checkpoint.md).
