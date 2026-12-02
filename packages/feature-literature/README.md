# @libre/feature-literature

**Owner:** P2. **Scope and tasks:** [`docs/plan/p2-literature.md`](../../docs/plan/p2-literature.md)

Paper search, screening, PDF reading and evidence. Provides the passages, papers, evidence, search and embed ports. They are fakes for now, marked `TODO(P2)`.

## Layout (copy this pattern)

| Path | What it is |
|---|---|
| `src/worker.ts` | Worker entry. Exports `literatureModule` (`FeatureModule`): its jobs, its `queries` (functions that its screens call) and any ports it provides. May use `@libre/core` and the database. |
| `src/renderer.tsx` | Renderer entry. Exports `literatureUI` (`FeatureUI`): nav entries and routes. Runs in the browser page, so nothing it imports may reach Node, `@libre/core`, `better-sqlite3` or drizzle. `test/renderer-safety.test.ts` checks this. |
| `src/screens/` | React screens. They read data with `useFeatureCall` from `@libre/ui`: [queries and screens](../../docs/team/queries-and-screens.md). |
| `test/setup.ts` | A project with this module's jobs and queries, for tests. |
| `src/jobs/` | Job handlers. `demo.ts` shows the approval pattern. When real jobs exist, delete it with `test/demo.test.ts`, its entry in `worker.ts` and the `demo` line in `renderer.tsx`. Nothing else needs it. |
| `src/db/schema.ts` | Drizzle tables. Every table name starts with `lit_`. No foreign keys to other areas' tables. |
| `src/migrations.ts` | Exports `migrationsFolder`, the path of `drizzle/`. |
| `drizzle/` | Generated migrations. Run `pnpm db:generate` after changing the schema; never edit by hand. |

Depend only on `@libre/contracts`, `@libre/core` and `@libre/ui`. Never import another `@libre/feature-*` package (`pnpm lint` fails if you do).
