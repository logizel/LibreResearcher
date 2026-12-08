# Writing a job handler

A **job** is one long piece of work, such as "search all sources for this sub-question". You write a `JobHandler` (see [contracts.md](contracts.md#module-job-and-query-types)). The runner in `@libre/core` runs it in the background worker.

The demo jobs are gone. For a small, correct example, read `packages/feature-literature/src/jobs/importPapers.ts` (saves rows, starts another job, audits), and `packages/feature-writing/src/jobs/review.ts` for one that checkpoints, asks for an approval and re-runs after it.

For quick reads and small changes from a screen, write a query instead: [queries-and-screens.md](queries-and-screens.md).

## The one thing to understand: handlers run again from the start

When your handler asks for an approval, the job **stops**. The runner throws away the run. After the researcher answers, the runner calls your handler **again from the first line**.

So everything before and after `ctx.approval(...)` runs more than once. You make that safe with a checkpoint and with ids that do not change.

```ts
async run(ctx, input) {
  ctx.progress('starting')

  // First run: stops here and waits. Second run: returns the answer straight away.
  const outcome = ctx.approval<unknown>('plan', 'plan', { summary: 'what you want approved' })
  if (outcome.status === 'rejected') return { ok: false }

  if (ctx.getCheckpoint() === null) {
    // Work that must happen once.
    // `lit_DemoItems` is the demo table in `src/db/schema.ts`. Use your own tables the same way.
    ctx.db
      .insert(lit_DemoItems)
      .values({ id: ctx.jobId, label: 'plan', createdAt: Date.now() })
      .onConflictDoNothing()
      .run()
    ctx.audit({ actor: 'agent', action: 'plan.saved', model: null, promptHash: null, detail: {} })
    ctx.checkpoint({ done: true })
  }
  return { ok: true }
}
```

## The rules

1. **Re-run safe.** Code that writes to the database or calls an outside service must be safe to run twice. Use `getCheckpoint` and `checkpoint` to skip work that is done.
2. **Stable ids.** Never make a new random id for a row on every run. Derive it from something that stays the same, such as the job id plus an index (`${ctx.jobId}:${n}`), and insert with `onConflictDoNothing()`.
3. **A crash can still duplicate an audit row.** If the app crashes after `ctx.audit(...)` but before `ctx.checkpoint(...)`, the next run audits again. Audit entries have random ids, so you get two rows. Put `audit` and `checkpoint` right next to each other, and accept that a rare duplicate is possible. Do not rely on the audit log being free of duplicates.
4. **Do not catch the pause.** `ctx.approval` throws a special signal to stop your handler. Never wrap it in a `try/catch` that swallows errors. If you must catch, rethrow what you did not expect.
5. **A rejected approval key cannot be asked again.** Each approval has a `key` (the first argument). Once it is answered, the same key always returns the same answer, even `rejected`. To ask the researcher again, use a **new key**, such as `plan#2`.
6. **Check what comes back from an edit.** When the outcome is `edited`, its `value` is untyped. Parse it with a Zod schema before you use it. If it is wrong, throw a clear error. Never fall back to the old value silently. The demo job shows how.
7. **Pass `ctx.signal`.** It is aborted when the researcher cancels, when the time limit passes, or when the project closes. Give it to every model call (`abortSignal: ctx.signal`) and to anything else that can be cancelled, such as `fetch` or a child process. Ports do not take a signal yet, so check `ctx.signal.aborted` between port calls in a long loop.
8. **After your run has ended, most of `ctx` stops working.** A handler that ignores its signal can keep running after a time-out or a cancel. Its calls to `ctx.progress`, `ctx.checkpoint`, `ctx.enqueue` and the rest then throw. **`ctx.db` still works**, so such a handler could go on writing. Stop when `ctx.signal` is aborted: check `ctx.signal.aborted` before each write in a long loop. Do not keep a `ctx` for later.

## Starting another job

```ts
import { sharedJob } from '@libre/contracts'

// A job of your own area.
ctx.enqueue('screen', { module: 'literature', type: 'literature.screen', input: { paperId } })

// A job of another area. A wrong name or input does not compile.
ctx.enqueue('redraft', sharedJob('writing.draft', { gapId, request: point.text }))
```

- `ctx.enqueue(key, request)` returns the new job's id. Because your handler runs again from the top, the `key` names the request: **the same key in the same job always means the same new job.** Use a key that stays the same, such as `screen:${paper.id}`.
- If the input differs the next time, the first one counts.
- The new job runs after the jobs that are already waiting, and it may start **while your job still runs** (see [Jobs run at the same time](#jobs-run-at-the-same-time)). It does not wait for you, and you cannot wait for it. It stays when your job fails or is cancelled.
- An unknown type or a wrong input throws at once. The one exception is a job of another area that is not built yet. It is stored and then fails by itself with "not available yet".
- The jobs that areas start in each other are listed in [contracts.md](contracts.md#jobs-that-one-area-starts-in-another). Agree on new ones there.
- **Limits.** One job may start at most **1000** jobs, over all its runs. A key it already used does not count again. A chain of jobs that start jobs may go at most **10 levels** below the job that began it. Going over fails the job, without a retry, even if you catch the error. The jobs it started before stay and run. If you need more, start the work in batches.

A screen starts a job with `invoke('jobs:enqueue', ...)`, with the same kind of request.

## Jobs run at the same time

Up to 3 jobs of the open project run at the same time. The researcher can set 1 to 8 on the Settings screen ("Jobs at the same time"). The oldest waiting job starts first. A job that waits for an approval does not count.

It is still one thread. Your handler and the others take turns at each `await`, and all of them use the one database connection. So:

1. **Never assume order between jobs.** A job you start may run beside you, and two research jobs may write at the same time. Make each job's writes stand on their own: stable ids, `onConflictDoNothing()`, no "read, then write later" across an `await`.
2. **Never leave a transaction open across an `await`.** Another job's statements would land inside it. Keep `ctx.db.transaction(...)` and `project.sqlite.transaction(...)` bodies synchronous.
3. **Do not block.** A loop that computes for five seconds stops every other job, and every screen, for five seconds.
4. **Mind outside limits.** Three research jobs may call the same source at once. Rate limits belong in the source client, shared by all jobs, not in each job.

A new limit counts for jobs that start after it is saved. Running jobs are never stopped because of it.

## When a job fails

Its open approvals are closed: they become `rejected` with the reason "Job failed". An audit entry `job.failed` lists them. Cancelling does the same with "Job cancelled".

## Limits and retries

Defaults, which you can change in `limits` on the handler:

| Limit | Default | Counts |
|---|---|---|
| `maxSteps` | 200 | calls to `ctx.step()`, **per job**, across all retries and re-runs after approvals. It is never reset |
| `maxMs` | 30 minutes | wall-clock time **per run** of the handler |
| `maxAttempts` | 3 | tries of the job |

- Call `ctx.step()` once for each unit of work that could loop (one model call, one page of results). Going over `maxSteps` fails the job. This is the protection against an agent that never stops.
- A run that throws an ordinary error is retried, waiting 0.5 s, then 1 s. The step limit, the time limit, a cancel and an approval pause are **not** retried.
- A long job with many approvals uses up steps across all of them. Raise `maxSteps` if you need to.

**What uses an attempt:**

| Event | Uses an attempt? |
|---|---|
| The first run | yes |
| A retry after an error | yes |
| The app crashed while the job ran, and it resumes | yes |
| The app was closed cleanly while the job ran, and it resumes | no |
| A re-run after an approval was answered | no |

If a job crashes the app often enough to use all its attempts, it is marked `failed` with an error that says it crashed.

## Calling a model

```ts
import { generateText, Output } from 'ai'

const [{ ref, model }] = ctx.models.forAgent('planner')
const { output } = await generateText({
  model,
  output: Output.object({ schema: PlannerOutputSchema }),
  prompt,
  abortSignal: ctx.signal,
})
ctx.step()
```

- `forAgent` returns a list of `{ ref, model }`. `ref` says which provider and model it is. Put it in `ctx.audit({ model: ref, ... })` and in fields such as `Gap.proposedBy`. Only two agents have a fixed count: `claimChecker` has exactly 2 entries and `gapFinder` at least 1. For every other agent the researcher may assign any number of models, so do not assume there is exactly one.
- Use `generateText` with `Output.object`. **Do not use `generateObject`**. It is deprecated in the AI SDK version we use.
- If the researcher has not assigned a model to the agent, `forAgent` throws `UnassignedAgentError`. With `LR_FAKE_MODELS=1` it returns fake models instead, and they answer `fake response` unless a script is given.

## Running local models (embeddings, rerankers)

Jobs and queries share one thread, so a local model run in a job holds up every screen. Measured in Electron: embedding 512 passages in batches of 16 blocked that thread 92% of the time, about 190 ms per batch. Run local models with `localModelThread` from `@libre/core` instead. It runs transformers.js in a thread of its own, keeps each model loaded once per process, and gives exactly the same results in the same total time; the longest stall drops to a few milliseconds.

```ts
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { localModelThread } from '@libre/core'

const thread = localModelThread({
  // Your package depends on transformers, so you say where it is.
  transformersUrl: pathToFileURL(createRequire(import.meta.url).resolve('@huggingface/transformers')).href,
  cacheDir: path.join(ctx.dataDir, 'models'),
})
const { data, dims } = await thread.embed('Xenova/all-MiniLM-L6-v2', texts, { pooling: 'mean', normalize: true, dtype: 'q8' })
const logits = await thread.scorePairs('Xenova/ms-marco-MiniLM-L-6-v2', query, texts) // one row per text
```

For the literature area this is one line each in `createTransformersEmbedder` and `createTransformersReranker`: pass a `load` that calls `thread.embed` or `thread.scorePairs`. A thread that dies fails the calls waiting on it, and the next call starts a new one. Do not use image models: `sharp` crashes Electron on Linux when it decodes an image.

## Running Python

`@libre/core` sets up Python for you, the first time a job needs it: it downloads uv, has it install Python 3.12, and creates one environment that all projects share, in the app's data folder. Nothing needs admin rights. Later calls return at once.

```ts
import { installPythonPackages, runPython } from '@libre/core'

const opts = {
  dataDir: ctx.dataDir,
  signal: ctx.signal,
  onProgress: (p) => ctx.progress(p.message, p), // "Downloading uv (3.1 of 17.3 MB)" and so on
}
await installPythonPackages(['docling==2.15.0'], opts) // pinned: name==version only
const { code, stdout, stderr } = await runPython(['-m', 'docling', file, '--to', 'json'], {
  ...opts,
  cwd: ctx.projectDir,
})
if (code !== 0) throw new Error(`Docling failed: ${stderr.slice(-2000)}`)
```

- `ensurePython(opts)` only sets Python up and returns `{ python }`, the path of its program.
- `installPythonPackages` skips packages already there at that version. Another version replaces the old one. Unpinned names, version ranges, URLs and options are refused.
- `runPython` resolves with the exit code whatever it is. It rejects only if Python cannot start, `signal` is aborted, or it prints more than 64 MB (`maxOutputBytes`). Write large results to a file in the project folder instead.
- The script sees only safe variables (`PATH`, the user's folders, temporary space, proxies) plus `env`. It never sees API keys, and never loads packages from the user's own Python.
- The first setup downloads about 50 MB, and a package like Docling much more. Raise your job's `maxMs` if needed, and pass `ctx.signal` so a cancel stops it.
- The pinned versions are in `packages/core/src/python/release.ts`. Changing them sets everything up again on each computer's next use.

## Never copy a whole error into the database

A model or network error can contain the researcher's API key (inside a request header or URL, for example). The worker removes keys from error messages that pass through its model wrapper and from `job.error`. It cannot clean what **you** copy somewhere else.

- When you put an error into `ctx.audit`, `ctx.progress` or an approval payload, copy **the message text only**: `e instanceof Error ? e.message : String(e)`.
- Never write the whole error object, its `cause`, its `requestBodyValues`, its response headers, or `JSON.stringify(e)`.

## Other habits

- After you write to your tables, call `ctx.dataChanged(topic?)`, so open screens load again.
- Folders: `ctx.projectDir` (the project) and `ctx.dataDir` (downloaded models and tools, shared by all projects). Source keys: [queries-and-screens.md](queries-and-screens.md#source-keys-and-settings).
- `ctx.progress(message, data?)` is what the researcher sees live. Say which source, which paper, which experiment. Put the same in `data` as a `ProgressData` from contracts, so the Jobs screen can show it: `ctx.progress('Searching arXiv', { source: 'arxiv', done: 3, total: 8 } satisfies ProgressData)`. The Jobs screen shows the newest event of a running job: its message, the source name, the paper title, the experiment and "3 of 8" with a bar. Each field is read on its own, so a wrong one is left out and the rest still show; `done` and `total` show only together, with `done` no more than `total`. A screen of your own can show the same with `ProgressSummary` from `@libre/ui`.
- To stream a model's text to the screen, use `streamText` and send the text written so far as `{ draft }` under one message, every 100 ms or so: `ctx.progress('Writing the answer', { draft })`. Send the whole text each time. The screens keep only the newest draft, so the log still shows one step. `literature.chat` does this; the Assistant shows the draft with `LiveText` from `@libre/ui` until the stored answer replaces it.
- Read other areas only through `ctx.ports`. Never import another feature package.
- Table names start with your prefix. No foreign keys to another area's tables. See [workflow.md](workflow.md#database-migrations).
- Test a handler by running it through `createJobRunner` with a real project from `openProject` in a temp folder. `test/setup.ts` and `test/demo.test.ts` in your package show how.
