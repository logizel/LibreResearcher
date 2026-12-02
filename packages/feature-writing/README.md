# @libre/feature-writing

**Owner:** P3. **Scope and tasks:** [`docs/plan/p3-ideas-writing.md`](../../docs/plan/p3-ideas-writing.md)

The editor, drafting and the claim checker. Provides no ports. `src/checks/loadPassages.ts` shows how to read passages through the port (`createFakePorts()` in tests) without any literature code.

## Layout (copy this pattern)

| Path | What it is |
|---|---|
| `src/worker.ts` | Worker entry. Exports `writingModule` (`FeatureModule`): its jobs and any ports it provides. May use `@libre/core` and the database. |
| `src/renderer.tsx` | Renderer entry. Exports `writingUI` (`FeatureUI`): nav entries and routes. Runs in the browser page, so nothing it imports may reach Node, `@libre/core`, `better-sqlite3` or drizzle. `test/renderer-safety.test.ts` checks this. |
| `src/screens/` | React screens. |
| `src/jobs/` | Job handlers. `demo.ts` shows the approval pattern; delete it when real jobs exist. |
| `src/db/schema.ts` | Drizzle tables. Every table name starts with `wr_`. No foreign keys to other areas' tables. |
| `src/migrations.ts` | Exports `migrationsFolder`, the path of `drizzle/`. |
| `drizzle/` | Generated migrations. Run `pnpm db:generate` after changing the schema; never edit by hand. |

Depend only on `@libre/contracts`, `@libre/core` and `@libre/ui`. Never import another `@libre/feature-*` package (`pnpm lint` fails if you do).
