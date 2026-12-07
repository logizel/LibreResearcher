# M2 integration checkpoint

M2's goal is that real data flows between areas. This file says how the checkpoint is tested, what it found, and what is still open. Owner: P1.

## How it is tested

| Test | Runs | What it proves |
|---|---|---|
| `apps/desktop/e2e/integration.spec.ts` | In CI, on every PR. No key, no network | The literature area's own research and process jobs store a paper and its passages. The other areas read them through the real ports, hidden text never reaches them, and the PDF viewer opens the PDF at a passage |
| `apps/desktop/e2e/real.spec.ts` | Only when a key is given | A new project goes through the planner, the research agents, PDF processing (Docling installs itself), the local models, screening and the writing area's claim check, with a real model and the real sources |
| `apps/desktop/e2e/smoke.spec.ts` | In CI | The platform, as before |

**The CI test.** It runs the literature area's real jobs inside the desktop app's test module (`apps/desktop/testing/literature.ts`). Only three things are fake: the search source (it returns one paper), Docling (it fails, so the real PDF.js fallback runs) and the embedder. The paper's PDF comes from a server the test starts on this computer, and the literature area's own `downloadPdf` fetches it. Page 1 of that PDF is normal text. Page 2 is drawn invisibly, as a planted instruction would be.

**The real-key test.** Run it on a computer with a screen, after `pnpm build`:

```bash
LR_E2E_KEY=… LR_E2E_MODEL=… LR_E2E_BASE_URL=https://…/v1 \
  pnpm --filter @libre/desktop e2e real
```

- `LR_E2E_PROVIDER` is the provider type. The default is `openai-compatible`. `openai`, `anthropic` and `google` need no `LR_E2E_BASE_URL`.
- `LR_E2E_MODEL_2` is a second model of another family on the same server. The claim checker needs two families. Without it, the claim comes out "unsure", and the test expects that.
- The test screens the 20 best ranked papers, not every paper: a real library needs hundreds of screening calls, which takes hours on a free tier. The app's Screen papers button still screens them all.
- `LR_E2E_TOPIC` replaces the topic (default: attention mechanisms in neural machine translation).
- The key is typed into the app the way a researcher types it. The test checks that it is in no profile file, no project file and not in the page. Do not put it in a file or a CI secret.
- The first run downloads uv, Python, Docling and the embedding and reranking models. Allow up to two hours. The test prints a summary at the end: counts and the time of each stage.

## Findings

| # | Owner | Finding | State |
|---|---|---|---|
| 1 | P2 | **In the built app, every paper failed processing**, so no passages were ever stored. PDF.js decides whether it runs in Node by `process.type`. The app's worker is Electron's utility process, where `process.type` is `'utility'`, so PDF.js acted as in a browser and threw `No "GlobalWorkerOptions.workerSrc" specified.` That broke the PDF.js fallback and the hidden-text check, which also runs after Docling. Unit tests did not see it, because they run as plain Node (`ELECTRON_RUN_AS_NODE`) | **Fixed in this PR** (P2 approves): `extractPdf` hands PDF.js its worker code (`globalThis.pdfjsWorker`). `test/pdfjs-electron.test.ts` sets `process.type` as the app has it, and fails without the fix |
| 2 | P3 | **Claims never link to the PDF with real data.** The writing area lists passages with `searchPassages({ text: ' ' })`, in `claims.evidence` and `sections.seedDemo`. The fake port matches every passage that contains a space. The real port returns nothing for blank text, and at most 15 results. So the claim chips stay plain text, and the sample section cites no passage. Suggested fix: load the cited passages by id with `getPassage`, as `checks/loadPassages.ts` already does. A passage picker should search with the researcher's text | **Fixed on `finish-pdf`**: `claims.evidence` loads the passages that claims cite with `getPassage`, `sections.seedDemo` uses `listPassages`, and the editor's passage picker searches with the researcher's text (`passages.search`). The e2e test runs again (no `fixme`) and passes |
| 3 | P2 | `literature.process` drops the reason a paper failed (`catch {}`), and `downloadPdf`'s `reason` is not kept either. The paper only shows `failed`. This is what hid finding 1. Suggested fix: store `error.message` (never a URL or a key) on the paper row or in the `process.done` audit entry | **Fixed on `finish-pdf`**: `lit_papers.pdf_error` keeps the reason, with URLs removed and cut to 300 characters (`safeReason`). The `process.done` audit entry lists the failures, and the Papers screen shows them |
| 4 | All | The `PassagesPort.searchPassages` contract does not say what blank text or `limit` do, and the fake and the real port differ: the fake counts substrings and has no limit range, the real one clamps `limit` to 8–15. Suggested fix: a `contracts:` PR that documents both rules in `ports.ts` and makes the fake follow them. If an area needs every passage of a paper, add an optional `listPassages` method | **Fixed on `finish-pdf`**: `ports.ts` documents both rules (blank text gives `[]`, `limit` is kept to 8–15, default 12), the fake follows them, and `PassagesPort.listPassages?` exists |
| 5 | P2 | The embedder and the reranker still run on the worker's one thread, so the first library search of a big project holds up every screen. `localModelThread` in `@libre/core` is ready for them (see [writing-jobs](../team/writing-jobs.md)) | **Fixed on `finish-pdf`**: both load through `localModelThread`, so their work runs off the worker's main thread |
| 6 | P2 | **Screening could not run on a real library.** `literature.screen` put every undecided paper in one prompt (title, abstract and up to 8 passages each). With 1244 papers no model takes it: Groq answered `Please reduce the length of the messages or completion.` | **Fixed in this PR** (P2 approves): papers go in batches of about 24 000 characters (`screeningBatches`), long passages and abstracts are cut in the prompt (the passage id stays), each answered batch goes into the checkpoint, and the limits are 1000 steps and 60 minutes. `test/screening-batches.test.ts`. Not yet tried with a real model |
| 7 | P1 or P2 | **The worker crashed on the first library search of a large project**: `The background worker stopped unexpectedly.` It happened in two of three real-key runs, with 1260 and 2117 passages. The system kept a core dump of both: SIGTRAP in `operator new` called from ONNX Runtime's `InferenceSession::Run`. The reranker scored up to 100 candidates (50 by keyword, 50 by meaning) in one model call, each padded to 512 tokens. ONNX Runtime asked for one huge block, and Electron's allocator ends the process when it cannot give one. Reproduced in Electron: 100 long pairs in one call crash, 16 do not. Small projects passed because fewer candidates were long | **Fixed in this PR** (P2 approves): the reranker scores 8 pairs per call (`RERANK_BATCH`). With 100 long pairs: 5.8 s and 770 MB, no crash. `test/rerank.test.ts`. The worker's exit code is now logged when it is not 0. Not yet tried in a full real-key run |
| 8 | P2 | The share of passages flagged as hidden text changed a lot between runs: 46 %, 8 % and 17 %. Planted text is rare in real papers, so the check may flag too much. A suspect: when PDF.js gives a different number of styles than text items, `flagsForStyles` hides the whole page. Check it on real papers before trusting the numbers | **Fixed on `finish-pdf`**, four causes: a font size of 1 (common with scaled text matrices) counted as "tiny"; a style and item count mismatch hid whole pages; Docling passages were hidden page by page; and the invisible text layer of OCR'd scans counted as planted text. Now flags come per character run from each glyph, a passage is hidden only when its box overlaps hidden text or repeats four hidden words in a row, and an image page whose text is all invisible is treated as OCR. Not yet re-measured on a real library |
| 9 | P1 and P2 | **`literature.process` hits its 60-minute limit on a fresh install.** The first PDF installs Docling inside the job. Docling pulls in torch, and the default Linux torch brings its CUDA libraries, several GB. On this computer, `uv pip install docling==2.15.0` ran 43 minutes without finishing. The install counts against the job's limit. Not confirmed from the app's log, because the test deletes its profile. Suggested fix: install the CPU-only torch (P1, `installPythonPackages`), keep the install out of the job's limit, and give Docling a time limit per paper so a slow paper falls back to PDF.js (P2) | **Fixed on `finish-pdf`**: on Linux, torch and torchvision come from the CPU-only index (`installPythonPackages` takes an https `indexUrl`); Docling installs once before the paper loop; the job's limit is 2 hours; each paper gets 5 minutes in Docling and falls back to PDF.js. Not yet tried in a real-key run |

The ideas port is real now (`feature-ideas/src/ports.ts`); the runs port became real at M3.

## What is left for the checkpoint

1. ~~Fix finding 9~~ (done on `finish-pdf`, needs the real-key run below).
2. ~~Fix finding 2 and remove `fixme`~~ (done on `finish-pdf`).
3. P1 runs `real.spec.ts` with a real key until it passes end to end, and adds its summary below.
4. Tag `v0.1.0`. Do it only after the real-key run passes: before finding 1 was fixed, the built app could not process any paper.

## Runs

| Date | Code | Who | Result |
|---|---|---|---|
| 2026-12-06 | This PR | P1 | `integration.spec.ts` passes. `real.spec.ts` was tried against a stand-in server on this computer, to check its steps up to the planner.  |
| 2026-12-06 | This PR, before finding 6 was fixed | P1 | Groq, `openai/gpt-oss-20b` (claim checker: `qwen/qwen3.8-27b`). 998 papers, 1260 passages (581 hidden), processing 12.7 min. Failed at the library search: the worker crashed (finding 7) |
| 2026-12-06 | Same | P1 | Same models. 1244 papers, 1500 passages (124 hidden), processing 14.9 min. Library search, embedding and the search port passed. Failed at screening: the prompt was too long (finding 6) |
| 2026-12-06 | This PR, with finding 6 fixed | P1 | Same models. 792 papers, 2117 passages (367 hidden), processing 19 min. Failed at the library search: the worker crashed (finding 7). Screening and the claim check were not reached |
| 2026-12-06 | This PR, with finding 7 fixed | P1 | Same models. 1222 papers, research 47 s. Failed at processing: `Time limit of 3600000 ms exceeded` after 60 min (finding 9). The library search, screening and the claim check were not reached |
