# M1 Screening and Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the researcher decide which papers to keep. A simple TypeScript ranker learns from earlier include/exclude choices, the screening agent suggests decisions with reasons and fills the evidence table from real passages, one approval confirms both, and other areas read the confirmed table through the real evidence port.

**Architecture:** The ranker is a Naive Bayes scorer over title and abstract tokens, trained on papers the researcher already decided. The screening job loads undecided papers, ranks them, gives the model each paper with a few of its visible passages, and asks for `ScreeningOutputSchema`. The job drops decisions and evidence cells that name unknown papers or passages, saves the agent's suggestions, then pauses on `approval kind: 'screened_papers'`. On approval it saves the researcher's rows, sets `lit_papers.included`, marks the evidence confirmed, and the evidence port returns exactly those confirmed cells.

**Tech Stack:** TypeScript, drizzle-orm + better-sqlite3, Vercel AI SDK (`generateText` + `Output.object`), vitest in Electron-as-Node.

**Spec:** `docs/plan/p2-literature.md` M1 sections "Screening (agent 3) and ranker"; `docs/architecture.md` sections 8 and 10; `docs/team/writing-jobs.md`.

## Global Constraints

- Only edit `packages/feature-literature/` and the M1 boxes in `docs/plan/p2-literature.md`.
- `lit_` tables only; no foreign keys to another area's tables.
- Evidence cells may only cite a visible passage of the same paper. An invented id is dropped, never stored.
- The job re-runs from the top after an approval: put the model's answer in the checkpoint before asking, and return early when the checkpoint says approved.
- Never store a key. Audit entries carry `model: ref`, `promptHash`, and counts only.
- Biome: single quotes, no semicolons, 100 columns. Run `pnpm lint && pnpm typecheck && pnpm test` before the final commit.
- Tests use fake models and never touch the network.

## Review Focus

- A model that invents a paper id or a passage id: the bad rows are dropped and the rest is kept.
- An edited approval with the wrong shape: the job fails with `The edited screening is not valid` and nothing is applied.
- A rejected approval: no paper's `included` changes and no evidence is confirmed.
- A re-run after approval: counts do not grow and no model call happens.
- A hidden passage cited by the model: dropped.
- No decided papers yet: the ranker keeps the relevance order.

---

### Task 1: Ranker

**Files:**
- Create: `packages/feature-literature/src/search/ranker.ts`
- Test: `packages/feature-literature/test/ranker.test.ts`

**Interfaces:**
- Produces `trainRanker(labeled: { paper: Paper; included: boolean }[]): (paper: Paper) => number`.
- Produces `rankPapers(papers: Paper[], labeled): Paper[]`, stable on equal scores.

- [ ] **Step 1: Write the failing test**

```ts
import type { Paper } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { rankPapers } from '../src/search/ranker'

const paper = (title: string): Paper => ({
  id: title as never, title, year: 2024, authors: [], sources: ['openalex'],
})

describe('rankPapers', () => {
  it('moves papers like the included ones to the top', () => {
    const labeled = [
      { paper: paper('Graph neural networks for molecules'), included: true },
      { paper: paper('Graph representation learning'), included: true },
      { paper: paper('Protein folding with transformers'), included: false },
      { paper: paper('Protein structure prediction'), included: false },
    ]
    const ranked = rankPapers(
      [paper('Protein folding again'), paper('Graph neural networks at scale')],
      labeled,
    )
    expect(ranked.map((p) => p.title)).toEqual([
      'Graph neural networks at scale',
      'Protein folding again',
    ])
  })

  it('keeps the input order when nothing is labeled', () => {
    const papers = [paper('B'), paper('A')]
    expect(rankPapers(papers, []).map((p) => p.title)).toEqual(['B', 'A'])
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/ranker.test.ts`
Expected: FAIL, because the module does not exist.

- [ ] **Step 3: Implement `ranker.ts`**

- `tokenize(text)` lowercases, splits on non-letters/digits, drops tokens of 2 characters or fewer and a small English stop-word set.
- Train one token count map for included papers and one for excluded, counting each token once per paper.
- Score with Laplace smoothing (`alpha = 1`), a vocabulary size of at least 1, and a prior from the label counts. No labels: every score is 0.
- `rankPapers` sorts by score descending, ties by the original index.

- [ ] **Step 4: Run the test**

Run: `pnpm test packages/feature-literature/test/ranker.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): screening ranker learned from decisions"
```

---

### Task 2: Screening and evidence tables

**Files:**
- Create: `packages/feature-literature/src/db/screening.ts`
- Modify: `packages/feature-literature/src/db/papers.ts`
- Test: `packages/feature-literature/test/screening-db.test.ts`

**Interfaces:**
- Produces `listUndecidedPapers(db): Paper[]`, `listDecidedPapers(db): { paper: Paper; included: boolean }[]`.
- Produces `saveScreeningDecisions(db, decisions: ScreeningDecision[]): void`, `listScreeningDecisions(db, by?): ScreeningDecision[]`.
- Produces `saveEvidence(db, cells: EvidenceCell[]): void`, `listEvidence(db, confirmedOnly?): EvidenceCell[]`.

- [ ] **Step 1: Write the failing test**

Seed two papers, set one included. Save an agent and a researcher decision for the included one, plus one evidence cell confirmed and one not. Assert: undecided lists only the other paper; decided returns the included one; decisions come back per `by`; evidence lists one or two depending on `confirmedOnly`; saving the same cell again replaces its value instead of adding a row.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/screening-db.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `listUndecidedPapers`: `where(isNull(lit_Papers.included))`, ordered by relevance desc then createdAt asc.
- `listDecidedPapers`: `where(isNotNull(lit_Papers.included))`.
- Decisions: insert with `onConflictDoUpdate` on the `(paperId, by)` primary key; `ts: Date.now()`.
- Evidence: insert with `onConflictDoUpdate` on `(paperId, column)`, setting `value`, `passageId` and `confirmed`.
- `listEvidence` orders by `paperId`, then `column`.

- [ ] **Step 4: Run the test**

Run: `pnpm test packages/feature-literature/test/screening-db.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): screening and evidence stores"
```

---

### Task 3: Screening job with one approval

**Files:**
- Create: `packages/feature-literature/src/agents/screening.ts`
- Create: `packages/feature-literature/src/jobs/screen.ts`
- Modify: `packages/feature-literature/src/worker.ts`
- Test: `packages/feature-literature/test/screen-job.test.ts`

**Interfaces:**
- Produces `ScreeningInputSchema = z.object({ paperIds: z.array(PaperIdSchema).optional() })` and `createScreenJob(deps?)`, type `literature.screen`.
- `ScreeningDeps { rank?: typeof rankPapers }`.
- The model call uses `ScreeningOutputSchema`; the approval kind is `screened_papers`.

- [ ] **Step 1: Write the failing tests**

```ts
import { ScreeningOutputSchema } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { savePapers } from '../src/db/papers'
import { replacePassages } from '../src/db/passages'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

const embedder = { dimensions: 384, embed: async (texts: string[]) => texts.map(() => new Float32Array(384)) }
const passage = (text: string, hidden = false) => ({ text, page: 1, bbox: [0, 0, 1, 1] as [number, number, number, number], hidden, kind: 'text' as const })

// Test 1: seed papers A (include) and B (exclude), give A one visible passage and one hidden.
// The fake model returns decisions for both, one evidence cell for A citing the visible passage,
// one evidence cell citing the hidden passage, and one decision for a paper id that does not exist.
// Enqueue literature.screen, tick: waiting_approval with kind screened_papers.
// The payload must contain only the two real decisions and only the visible evidence cell.
// Approve, tick: paper A included, B excluded, lit_screening has by=agent and by=researcher rows,
// lit_evidence has one confirmed cell, and runner status is succeeded.
// Set the job back to queued, tick: counts unchanged.
// Test 2: edited approval with { decisions: 'nope' } -> failed with /edited screening is not valid/i,
// no included flags change.
// Test 3: rejected approval -> no included flags change and no confirmed evidence.
```

Use `createLiteratureModule({ screening: { rank: (papers) => papers } })` if the ranker needs to be fixed; the default ranker is fine too.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test packages/feature-literature/test/screen-job.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `agents/screening.ts`**

`ScreeningPrompt(ranked, passagesByPaper)` builds a plain-English prompt with, for each paper: id, title, year, venue, abstract, and up to eight visible passages as `[pas_id] text`. It states the JSON shape of `ScreeningOutputSchema`, that every decision needs a one-sentence reason, that evidence cells use `method`, `dataset`, `metric` or `result`, and that a passage id must be copied exactly from the list.

- [ ] **Step 4: Implement `jobs/screen.ts`**

- Checkpoint `{ draft: ScreeningOutput; approved?: boolean }`; if approved, return the counts.
- Papers: `input.paperIds` through `getStoredPaper`, else `listUndecidedPapers`; if empty, audit `screening.empty` and return zeros.
- Rank with `deps.rank ?? rankPapers` and `listDecidedPapers`.
- Without a draft: `ctx.models.forAgent('screening')`, require one model, call `generateText` with `Output.object({ schema: ScreeningOutputSchema })`, `ctx.step()`, audit `screening.generated` with counts and a sha256 of the prompt, save the checkpoint.
- Clean the draft: keep decisions whose `paperId` is in the ranked set (force `by: 'agent'`); keep evidence whose paper is decided include and whose `passageId` is a visible passage of that same paper. Save the agent decisions with `saveScreeningDecisions`, `saveEvidence` with `confirmed: false`.
- `ctx.approval('screened_papers', 'screened_papers', draft)`.
- Rejected: audit `screening.rejected`, return zeros.
- Edited: `ScreeningOutputSchema.safeParse(outcome.value)`, throw `The edited screening is not valid: ...` on failure.
- Approved: for each decision `setPaperIncluded`, save the researcher's rows, save evidence with `confirmed: true`, audit `screening.approved`, checkpoint `{ draft: final, approved: true }`, return `{ decisions, evidence }`.
- Limits `{ maxSteps: 100, maxMs: 15 * 60_000 }`.

- [ ] **Step 5: Wire the job**

Add `screening?: ScreeningDeps` to `LiteratureModuleDeps` and `createScreenJob(deps.screening)` to `jobs`.

- [ ] **Step 6: Run the tests**

Run: `pnpm test packages/feature-literature/test/screen-job.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): screening job with one approval"
```

---

### Task 4: Real evidence port

**Files:**
- Modify: `packages/feature-literature/src/ports.ts`
- Modify: `packages/feature-literature/src/worker.ts`
- Test: `packages/feature-literature/test/ports.test.ts`

**Interfaces:**
- `evidence.getConfirmedTable()` returns `listEvidence(base.db, true)`.
- The worker no longer imports `createFakePorts`; every port is real.

- [ ] **Step 1: Extend the failing test**

Save one confirmed and one unconfirmed evidence cell through `saveEvidence`, then assert `createPorts(context).evidence?.getConfirmedTable()` returns only the confirmed cell.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test packages/feature-literature/test/ports.test.ts`
Expected: FAIL, because the evidence port is still fake.

- [ ] **Step 3: Implement and wire**

Add `evidence` to `createPorts`. In `worker.ts`, `providePorts: (ctx) => createPorts(ctx)` and drop the fake import.

- [ ] **Step 4: Run the tests**

Run: `pnpm test packages/feature-literature/test/ports.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/feature-literature
git commit -m "feat(literature): real evidence port"
```

---

### Task 5: Whole-chunk verification and plan update

**Files:**
- Modify: `docs/plan/p2-literature.md`

- [ ] **Step 1: Run the package suite** — `pnpm test --project feature-literature`
- [ ] **Step 2: Run `pnpm lint && pnpm typecheck && pnpm test`**
- [ ] **Step 3: Tick the three screening/evidence boxes in the M1 section**
- [ ] **Step 4: Commit** — `docs(literature): tick screening and evidence in P2's plan`

---

## Self-Review

**Spec coverage:** ranker (Task 1), include/exclude suggestions with reasons and the `screened_papers` approval (Task 3), evidence table with a passage per cell (Tasks 2 and 3), confirmation by the researcher (Task 3), confirmed table for other areas (Task 4).

**Type consistency:** `ScreeningDecision` and `EvidenceCell` come from contracts; the job's draft is `ScreeningOutput`, the same shape as the approval payload.

**Open decisions recorded for execution:** the prompt's passage cap is eight; the ranker is Naive Bayes with Laplace smoothing; a rejected approval leaves earlier agent rows in `lit_screening` but never sets `included` or confirms evidence.
