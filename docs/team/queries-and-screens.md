# Queries and screens

A **screen** runs in the window. It cannot touch the database. A **query** is a small function in the background worker that a screen can call. Together they are how your screens read and change your own data.

Use a **job** for long work (minutes, many steps, approvals): see [writing-jobs.md](writing-jobs.md). Use a **query** for quick reads and small changes.

## Add a query

In your package's `src/worker.ts`:

```ts
import type { QueryHandler } from '@libre/contracts'
import { z } from 'zod'
import { lit_Papers } from './db/schema'

const listPapers: QueryHandler<{ year: number }> = {
  input: z.object({ year: z.number() }),
  run: (ctx, { year }) =>
    ctx.db.select().from(lit_Papers).where(eq(lit_Papers.year, year)).all(),
}

const renamePaper: QueryHandler<{ id: string; title: string }> = {
  input: z.object({ id: z.string(), title: z.string() }),
  run(ctx, { id, title }) {
    ctx.db.update(lit_Papers).set({ title }).where(eq(lit_Papers.id, id)).run()
    ctx.dataChanged('papers') // open screens load again
  },
}

export const literatureModule: FeatureModule = {
  // ...
  queries: { 'papers.list': listPapers, 'papers.rename': renamePaper },
}
```

(`eq` comes from `drizzle-orm`.) Nothing else needs a change: not the contracts, not `apps/desktop`.

## Call it from a screen

```tsx
import { Button, featureCall, LoadingState, useFeatureCall } from '@libre/ui'

export function Papers() {
  const { data, error, loading } = useFeatureCall<{ id: string; title: string }[]>(
    'literature',
    'papers.list',
    { year: 2024 },
    { topics: ['papers'] },
  )
  if (error) return <p role="alert">{error}</p>
  if (!data) return loading ? <LoadingState label="Loading items" timer={false} /> : <p>Nothing yet.</p>
  return (
    <ul className="lit-papers">
      {data.map((p) => (
        <li key={p.id}>
          {p.title}
          <Button onClick={() => featureCall('literature', 'papers.rename', { id: p.id, title: 'New' })}>
            Rename
          </Button>
        </li>
      ))}
    </ul>
  )
}
```

| Helper in `@libre/ui` | What it does |
|---|---|
| `useFeatureCall<T>(module, name, input?, { topics? })` | Calls a query. Calls it again when the module announces a change, when another project opens, and when `input` changes. `input` must be plain JSON |
| `featureCall<T>(module, name, input?)` | Calls a query once, for example when a button is clicked. Binary input is fine |
| `useJobs()`, `useApprovals()` | Live lists of the open project's jobs and approvals |
| `invoke(channel, ...)` | Any other request, such as `invoke('jobs:enqueue', { module, type, input })` |

For waiting and agent work, use these instead of plain text, so every screen looks and moves the same:

| Component in `@libre/ui` | Use it for |
|---|---|
| `<LoadingState label="Loading papers" timer={false} />` | A query that has not answered yet. Keep the timer for work that takes seconds, and pass `since={job.createdAt}` to count from a job's start |
| `<PixelLoader />` | The same loader without a label, for small spaces such as an icon |
| `<ThinkingTrace working label="Screening" doneLabel="Screened 40 papers" steps={messages} />` | An agent's steps, open while it works |
| `<StreamingText text={answer} animate citations={[{ n: 1, id: passageId, onOpen }]} />` | Model text. Ids in the text become numbered source chips; `animate` streams it in once |
| `<CodeBlock code={text} language="json" filename="setup.json" />` | JSON, code, logs (`language="text"`) and unified diffs (`language="diff"`), with Copy |

Call only your **own** module's queries. They are private to your area and can change any time. To read another area's data, use a port inside your own query.

## Rules for queries

1. **Short.** The limit is 30 seconds. Set `maxMs` on the query to change it. Pass `ctx.signal` to anything that can be cancelled.
2. **Do not block.** Queries and jobs share one thread. A loop that computes for five seconds freezes every screen for five seconds. Put heavy work in a job, and let the job wait for something now and then.
3. **Announce changes.** After a write, call `ctx.dataChanged(topic?)`. Jobs have it too. Without it, open screens stay old.
4. **Return plain data.** Objects, arrays, text, numbers and `Uint8Array`. No functions and no class objects.
5. **Write only to your own tables**, and never leave a transaction open across an `await`.
6. **A query has no approvals, checkpoints or `enqueue`.** To start a job, the screen uses `invoke('jobs:enqueue', ...)`.

When the project closes, running queries are stopped and their calls fail with "The project was closed." When the worker crashes, they fail with "The background worker stopped unexpectedly."

## What a query gets (`QueryContext`)

`db`, `ports`, `models`, `signal`, `settings`, `secret(id)`, `projectDir`, `dataDir`, `readFile(path)`, `dataChanged(topic?)` and `audit(entry)`. [contracts.md](contracts.md#module-job-and-query-types) says what each one is.

## Files and PDFs

A screen never opens a file by its path. The page cannot read the computer's files at all. Use a query:

```ts
'pdf.bytes': { input: z.string(), run: (ctx, name) => ctx.readFile(`pdfs/${name}`) }
```

`ctx.readFile` reads only inside the open project's folder. It refuses `..`, full paths, and links that lead out. It gives exactly the file's bytes as a `Uint8Array`, and so does the screen:

```ts
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const here = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href

const data = await featureCall<Uint8Array>('literature', 'pdf.bytes', 'a.pdf')
const doc = await pdfjs.getDocument({
  data,
  wasmUrl: here('wasm'),
  cMapUrl: here('cmaps'),
  standardFontDataUrl: here('standard_fonts'),
  iccUrl: here('iccs'),
}).promise
```

- The build copies PDF.js's helper files to `pdfjs/` beside the page. You do not have to do anything for that.
- The page's security rules block WebAssembly in the page. Checked on 2026-12-02: PDF.js still draws text and JPEG 2000 images with the rules as they are, so they were not loosened. JBIG2 images were not tried.
- PDF.js needs a browser page as soon as it is imported. Load such a screen only when it is opened: `const Viewer = lazy(() => import('./screens/Viewer'))`. The app shows a loader meanwhile.
- A small file imported with `?url` becomes part of the code, and the page may not `fetch` that. Write `?url&no-inline` for files you fetch yourself.

## Source keys and settings

| In a job, query, tool or port | What you get |
|---|---|
| `ctx.secret('core')` | The stored key, or `null`. Ids: `core`, `semanticScholar`, `zotero` |
| `ctx.settings.unpaywallEmail` | The setting, or `undefined` |

- The researcher fills these in on the Settings screen, which builds its fields from the lists in [`sources.ts`](../../packages/contracts/src/sources.ts). To add a key or a setting, add it there. Nothing else needs a change.
- Read them when you need them. Do not keep them: the researcher can change them.
- **Never put a key in a table, a progress message, an audit entry or an answer to a screen.** Send it in a request header, not in the address. The app removes source keys (8 or more characters) from errors and from what goes through `ctx.progress`, `ctx.audit`, `ctx.checkpoint`, `ctx.approval`, `ctx.enqueue`, `ctx.dataChanged` and query answers. It cannot clean what **you** write to your own tables or files.

## Styles

One stylesheet rule can break another area's screen. Start every class name with your area's prefix:

| Area | Prefix |
|---|---|
| literature | `lit-` |
| ideas | `idea-` |
| writing | `wr-` |
| experiments | `exp-` |
| the app itself | `app-` |
| `@libre/ui` | `lr-` (its colors and spacing, such as `var(--lr-space-3)`, are for every area) |

Never style plain elements (`table { ... }`). Write `.lit-papers table { ... }`.

### The look

The app looks like Orca: neutral greys, a near-black primary button, faint borders, 13–14px
text, the Geist font, and a dark theme (the `.dark` class on `<html>`). To fit in, use what
`@libre/ui` already has instead of your own colors:

- **Components.** `Button` (`variant`: `default`, `primary`, `secondary`, `danger`, `ghost`,
  `ghost-muted`, `link`; `size`: `xs`, `sm`, `md`, `lg`, `icon`, `icon-sm`, `icon-xs`),
  `Badge`, `Card` (with `CardHeader`, `CardTitle`, `CardDescription`, `CardBody`,
  `CardFooter`), `Alert`, `Tabs`, `Input`, `Textarea`, `Select`, `Label`, `Tooltip`,
  `DropdownMenu…`, `Kbd`, `StatusDot`, `EmptyState`. For a field you build yourself,
  `fieldClass` is the input style.
- **Tailwind colors.** `background`, `foreground`, `card`, `muted`, `muted-foreground`,
  `accent`, `border`, `input`, `ring`, `primary`, `primary-foreground`, `destructive`,
  `success`, `warning`. Opacity works: `bg-primary/10`. The older names (`bg`, `surface`,
  `text`, `text-muted`, `danger`) still work.
- **In CSS.** `var(--foreground)`, `var(--muted)`, `var(--border)` and the rest. The older
  `var(--lr-color-…)` names point at the same colors.
- **Icons.** `lucide-react`, as Orca uses. Add it to your package if you need it.

Every area's Tailwind classes are built, so you can use any of them in your screens.

## Screens

- Add a screen in `src/renderer.tsx`: an entry in `routes`, and one in `nav` if it belongs in the menu. Start its path with your area, such as `/literature/papers`.
- An error in your screen shows as "This screen failed" and the rest of the app keeps working.
- `window.libre`, `.css` imports and `?url` imports have types in every feature package.
- Test a screen in `test/<name>.test.tsx`. The first line must be `// @vitest-environment jsdom`. `test/Home.test.tsx` shows how. Test a query with `setup().queries.call(...)` from `test/setup.ts`.
